package main

import (
	"bytes"
	"context"
	"flag"
	"fmt"
	"go/ast"
	"go/format"
	"go/parser"
	"go/printer"
	"go/token"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const solutionMarker = "<!-- check:solution -->"

var goFenceOpen = regexp.MustCompile("^```go(?:\\b|$)")

// stdlibByName maps package identifiers used in exercise solutions to their
// standard library import paths.
var stdlibByName = map[string]string{
	"atomic":  "sync/atomic",
	"bytes":   "bytes",
	"context": "context",
	"errors":  "errors",
	"fmt":     "fmt",
	"fnv":     "hash/fnv",
	"heap":    "container/heap",
	"io":      "io",
	"list":    "container/list",
	"log":     "log",
	"math":    "math",
	"os":      "os",
	"rand":    "math/rand",
	"reflect": "reflect",
	"runtime": "runtime",
	"signal":  "os/signal",
	"slices":  "slices",
	"sort":    "sort",
	"strconv": "strconv",
	"strings": "strings",
	"sync":    "sync",
	"time":    "time",
	"unicode": "unicode",
}

func runSolutions(args []string) error {
	fs := flag.NewFlagSet("solutions", flag.ExitOnError)
	src := srcFlag(fs, "head")
	docsSrc := fs.String("docs", "", "which copy of solutions/*.md to read (defaults to -src)")
	race := fs.Bool("race", true, "run with the race detector")
	count := fs.Int("count", 1, "run each solution test suite this many times")
	timeout := fs.Duration("timeout", 2*time.Minute, "timeout per exercise")
	fs.Parse(args)

	// Always read exercise Go scaffolds and tests from the chosen git tree
	// (default HEAD), never mixing in uncommitted WIP files unless asked.
	t, err := openTree(*src)
	if err != nil {
		return err
	}
	defer t.close()

	docs := t
	if *docsSrc != "" && *docsSrc != *src {
		docs, err = openTree(*docsSrc)
		if err != nil {
			return err
		}
		defer docs.close()
	}

	ids, err := pick(t, fs.Args())
	if err != nil {
		return err
	}
	if !checkSolutions(t, docs, ids, *race, *count, *timeout) {
		return failed{}
	}
	return nil
}

func checkSolutions(t, docs *tree, ids []string, race bool, count int, timeout time.Duration) bool {
	if len(ids) == 0 {
		return true
	}

	verdicts := make([]verdict, len(ids))
	sem := make(chan struct{}, max(1, runtime.NumCPU()/2))
	var wg sync.WaitGroup
	for i, id := range ids {
		wg.Add(1)
		sem <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			verdicts[i] = checkSolution(t, docs, id, race, count, timeout)
		}()
	}
	wg.Wait()

	ok, passed := true, 0
	for _, v := range verdicts {
		if v.ok {
			passed++
			if len(verdicts) <= 5 {
				fmt.Printf("ok   %s: %s\n", v.id, v.detail)
			}
		} else {
			ok = false
			fmt.Fprintf(os.Stderr, "FAIL %s: %s\n", v.id, v.detail)
		}
	}
	if len(verdicts) > 5 || !ok {
		fmt.Printf("solutions (%s): %d of %d pass%s\n", t.src, passed, len(verdicts), raceNote(race))
	}
	return ok
}

func checkSolution(t, docs *tree, id string, race bool, count int, timeout time.Duration) verdict {
	docPath := "solutions/" + id + ".md"
	doc, err := docs.read(docPath)
	if err != nil {
		return verdict{id, false, fmt.Sprintf("missing %s: %v", docPath, err)}
	}
	blocks := extractMarkedGoBlocks(string(doc))
	if len(blocks) == 0 {
		return verdict{id, false, fmt.Sprintf("no ```go block marked with %s in %s", solutionMarker, docPath)}
	}
	scaffold, err := t.read(id + "/main.go")
	if err != nil {
		return verdict{id, false, fmt.Sprintf("missing %s/main.go: %v", id, err)}
	}
	mainSrc, err := assembleSolution(scaffold, blocks)
	if err != nil {
		return verdict{id, false, fmt.Sprintf("assemble solution: %v", err)}
	}

	dir, err := os.MkdirTemp("", "check-sol-")
	if err != nil {
		return verdict{id, false, err.Error()}
	}
	defer os.RemoveAll(dir)

	copies := []string{"go.mod", "go.sum"}
	for _, f := range t.files {
		if strings.HasPrefix(f, id+"/") && f != id+"/main.go" && strings.HasSuffix(f, ".go") {
			copies = append(copies, f)
		}
	}
	for _, f := range copies {
		b, err := t.read(f)
		if err != nil {
			if f == "go.sum" {
				continue
			}
			return verdict{id, false, err.Error()}
		}
		if err := writeFile(filepath.Join(dir, f), b); err != nil {
			return verdict{id, false, err.Error()}
		}
	}
	if err := writeFile(filepath.Join(dir, id, "main.go"), mainSrc); err != nil {
		return verdict{id, false, err.Error()}
	}

	ctx, cancel := context.WithTimeout(context.Background(), timeout+30*time.Second)
	defer cancel()
	testArgs := []string{"test", fmt.Sprintf("-count=%d", count), "-timeout=" + timeout.String()}
	if race {
		testArgs = append(testArgs, "-race")
	}
	testArgs = append(testArgs, "./"+id)
	cmd := exec.CommandContext(ctx, "go", testArgs...)
	cmd.Dir = dir
	start := time.Now()
	out, err := cmd.CombinedOutput()
	took := time.Since(start)
	if err != nil {
		return verdict{id, false, fmt.Sprintf("tests failed (%.1fs):\n%s", took.Seconds(), tail(string(out), 30))}
	}
	return verdict{id, true, fmt.Sprintf("passed in %.1fs (%d block(s))%s", took.Seconds(), len(blocks), raceNote(race))}
}

// extractMarkedGoBlocks collects every ```go fence immediately preceded
// (ignoring blank lines) by <!-- check:solution -->.
func extractMarkedGoBlocks(md string) []string {
	lines := strings.Split(md, "\n")
	var blocks []string
	marked := false
	inGo := false
	inOther := false
	var buf []string
	for _, raw := range lines {
		trim := strings.TrimSpace(raw)
		if inGo {
			if strings.HasPrefix(trim, "```") {
				blocks = append(blocks, strings.Join(buf, "\n"))
				inGo = false
				buf = nil
			} else {
				buf = append(buf, raw)
			}
			continue
		}
		if inOther {
			if strings.HasPrefix(trim, "```") {
				inOther = false
			}
			continue
		}
		if trim == solutionMarker {
			marked = true
			continue
		}
		if goFenceOpen.MatchString(trim) {
			if marked {
				inGo = true
				buf = nil
				marked = false
			} else {
				inOther = true
			}
			continue
		}
		if strings.HasPrefix(trim, "```") {
			inOther = true
			marked = false
			continue
		}
		if trim != "" {
			marked = false
		}
	}
	return blocks
}

// assembleSolution returns a complete main.go from marked solution blocks.
// Full package-main blocks are used as-is; snippets are AST-spliced into the
// scaffold main.go with imports reconciled automatically.
func assembleSolution(scaffold []byte, blocks []string) ([]byte, error) {
	joined := strings.TrimSpace(strings.Join(blocks, "\n\n"))
	if (strings.HasPrefix(joined, "package main") || strings.Contains("\n"+joined, "\npackage main\n")) && strings.Contains(joined, "func main(") {
		formatted, err := format.Source([]byte(joined + "\n"))
		if err != nil {
			return nil, fmt.Errorf("format full block: %w", err)
		}
		return formatted, nil
	}
	// Strip a leading "package main" header when splicing a partial file that
	// omits main() or scaffold helpers (for example, 02-race-in-cache).
	snippet := joined
	if strings.HasPrefix(snippet, "package main") {
		fset := token.NewFileSet()
		if pf, err := parser.ParseFile(fset, "partial.go", snippet, 0); err == nil {
			var parts []string
			for _, d := range pf.Decls {
				if gd, ok := d.(*ast.GenDecl); ok && gd.Tok == token.IMPORT {
					continue
				}
				var b bytes.Buffer
				if err := printer.Fprint(&b, fset, d); err == nil {
					parts = append(parts, b.String())
				}
			}
			snippet = strings.Join(parts, "\n\n")
		}
	}

	fset := token.NewFileSet()
	base, err := parser.ParseFile(fset, "main.go", scaffold, 0)
	if err != nil {
		return nil, fmt.Errorf("parse scaffold: %w", err)
	}
	snip, err := parser.ParseFile(fset, "snippet.go", "package main\n\n"+snippet+"\n", 0)
	if err != nil {
		return nil, fmt.Errorf("parse snippet: %w", err)
	}

	// Capture scaffold imports so aliases and sub-packages (e.g. math/rand/v2)
	// are preserved if still referenced.
	existingImports := map[string]string{}
	for _, imp := range base.Imports {
		p, err := strconv.Unquote(imp.Path.Value)
		if err != nil {
			continue
		}
		name := filepath.Base(p)
		if imp.Name != nil {
			name = imp.Name.Name
		} else if name == "v2" || name == "v3" {
			name = filepath.Base(filepath.Dir(p))
		}
		existingImports[name] = p
	}

	// Collect replacement keys from snippet declarations.
	snipFuncs := map[string]bool{}
	snipTypes := map[string]bool{}
	snipValues := map[string]bool{}
	for _, d := range snip.Decls {
		switch decl := d.(type) {
		case *ast.FuncDecl:
			snipFuncs[funcKey(decl)] = true
		case *ast.GenDecl:
			for _, spec := range decl.Specs {
				switch s := spec.(type) {
				case *ast.TypeSpec:
					snipTypes[s.Name.Name] = true
				case *ast.ValueSpec:
					for _, ident := range s.Names {
						snipValues[ident.Name] = true
					}
				}
			}
		}
	}

	var merged []ast.Decl
	for _, d := range base.Decls {
		switch decl := d.(type) {
		case *ast.FuncDecl:
			if snipFuncs[funcKey(decl)] {
				continue
			}
			merged = append(merged, decl)
		case *ast.GenDecl:
			if decl.Tok == token.IMPORT {
				continue
			}
			var kept []ast.Spec
			for _, spec := range decl.Specs {
				switch s := spec.(type) {
				case *ast.TypeSpec:
					if !snipTypes[s.Name.Name] {
						kept = append(kept, s)
					}
				case *ast.ValueSpec:
					var names []*ast.Ident
					var vals []ast.Expr
					for i, ident := range s.Names {
						if snipValues[ident.Name] {
							continue
						}
						names = append(names, ident)
						if i < len(s.Values) {
							vals = append(vals, s.Values[i])
						}
					}
					if len(names) > 0 {
						cp := *s
						cp.Names = names
						if len(s.Values) == len(s.Names) {
							cp.Values = vals
						}
						kept = append(kept, &cp)
					}
				default:
					kept = append(kept, spec)
				}
			}
			if len(kept) > 0 {
				cp := *decl
				cp.Specs = kept
				merged = append(merged, &cp)
			}
		default:
			merged = append(merged, d)
		}
	}
	for _, d := range snip.Decls {
		if gd, ok := d.(*ast.GenDecl); ok && gd.Tok == token.IMPORT {
			continue
		}
		merged = append(merged, d)
	}

	usedPkgs := referencedPackages(merged, existingImports)
	sort.Strings(usedPkgs)

	var buf bytes.Buffer
	buf.WriteString("package main\n\n")
	if len(usedPkgs) > 0 {
		buf.WriteString("import (\n")
		for _, p := range usedPkgs {
			fmt.Fprintf(&buf, "\t%q\n", p)
		}
		buf.WriteString(")\n\n")
	}
	for _, d := range merged {
		if err := printer.Fprint(&buf, fset, d); err != nil {
			return nil, fmt.Errorf("print decl: %w", err)
		}
		buf.WriteString("\n\n")
	}
	formatted, err := format.Source(buf.Bytes())
	if err != nil {
		return nil, fmt.Errorf("format spliced file: %w\n%s", err, buf.String())
	}
	return formatted, nil
}

func funcKey(fn *ast.FuncDecl) string {
	if fn.Recv == nil || len(fn.Recv.List) == 0 {
		return fn.Name.Name
	}
	t := fn.Recv.List[0].Type
	if star, ok := t.(*ast.StarExpr); ok {
		t = star.X
	}
	if ident, ok := t.(*ast.Ident); ok {
		return ident.Name + "." + fn.Name.Name
	}
	return fn.Name.Name
}

// referencedPackages finds package import paths referenced as pkg.Sym in decls.
func referencedPackages(decls []ast.Decl, existing map[string]string) []string {
	// Skip top-level declarations (types, vars, funcs) whose names could shadow
	// a stdlib package name.
	topLevel := map[string]bool{}
	for _, d := range decls {
		switch decl := d.(type) {
		case *ast.FuncDecl:
			if decl.Recv == nil {
				topLevel[decl.Name.Name] = true
			}
		case *ast.GenDecl:
			for _, spec := range decl.Specs {
				switch s := spec.(type) {
				case *ast.TypeSpec:
					topLevel[s.Name.Name] = true
				case *ast.ValueSpec:
					for _, n := range s.Names {
						topLevel[n.Name] = true
					}
				}
			}
		}
	}

	needed := map[string]bool{}
	lookupPkg := func(name string) (string, bool) {
		if topLevel[name] {
			return "", false
		}
		if p, ok := existing[name]; ok {
			return p, true
		}
		p, ok := stdlibByName[name]
		return p, ok
	}

	for _, d := range decls {
		locals := map[string]bool{}
		if fn, ok := d.(*ast.FuncDecl); ok {
			collectLocalNames(fn, locals)
		}
		ast.Inspect(d, func(n ast.Node) bool {
			sel, ok := n.(*ast.SelectorExpr)
			if !ok {
				return true
			}
			ident, ok := sel.X.(*ast.Ident)
			if !ok || locals[ident.Name] {
				return true
			}
			if p, ok := lookupPkg(ident.Name); ok {
				needed[p] = true
			}
			return true
		})
	}

	var out []string
	for p := range needed {
		out = append(out, p)
	}
	slices.Sort(out)
	return out
}

func collectLocalNames(fn *ast.FuncDecl, out map[string]bool) {
	addFields := func(fl *ast.FieldList) {
		if fl == nil {
			return
		}
		for _, f := range fl.List {
			for _, n := range f.Names {
				if n.Name != "_" {
					out[n.Name] = true
				}
			}
		}
	}
	addFields(fn.Recv)
	addFields(fn.Type.Params)
	addFields(fn.Type.Results)
	if fn.Body == nil {
		return
	}
	ast.Inspect(fn.Body, func(n ast.Node) bool {
		switch s := n.(type) {
		case *ast.AssignStmt:
			if s.Tok == token.DEFINE {
				for _, e := range s.Lhs {
					if id, ok := e.(*ast.Ident); ok && id.Name != "_" {
						out[id.Name] = true
					}
				}
			}
		case *ast.RangeStmt:
			if s.Tok == token.DEFINE {
				if id, ok := s.Key.(*ast.Ident); ok && id.Name != "_" {
					out[id.Name] = true
				}
				if id, ok := s.Value.(*ast.Ident); ok && id.Name != "_" {
					out[id.Name] = true
				}
			}
		case *ast.ValueSpec:
			for _, id := range s.Names {
				if id.Name != "_" {
					out[id.Name] = true
				}
			}
		case *ast.FuncLit:
			addFields(s.Type.Params)
			addFields(s.Type.Results)
		}
		return true
	})
}
