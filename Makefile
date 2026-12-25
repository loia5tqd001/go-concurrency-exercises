# Entry points for people and agents. AGENTS.md says when to run each one.
# All of them call tools/check, which holds the rules.

.PHONY: setup lint gen check solutions verify try web-data web-check web-shots

# Install the commit gate (.githooks/pre-commit). Run once per clone.
setup:
	git config core.hooksPath .githooks

# Static rules on the working tree: layout, README tables, docs, gofmt.
lint:
	go run ./tools/check lint

# Rewrite the README sections that are derived from the overview table.
gen:
	go run ./tools/check gen

# Every scaffold in the index builds, passes go vet, and fails its own tests fast.
check: lint
	go run ./tools/check scaffolds

# Every marked reference solution in solutions/ passes go test -race against HEAD.
solutions:
	go run ./tools/check solutions -src=head

# EX=36: your scaffold in the working tree fails its tests 10 times in 10.
verify:
	go run ./tools/check scaffolds -src=worktree -runs=10 $(EX)

# EX=36 MAIN=/tmp/ref.go: a candidate solution passes 20 runs with -race,
# in a temp copy. No main.go in the repo is touched.
try:
	go run ./tools/check try $(EX) $(MAIN)

# The web app reads git HEAD, so commit README changes before rebuilding.
web-data:
	cd web && npm run prepare-data

web-check: web-data
	cd web && npm run check-visuals && npm run test-web && npx vite build && npm run check-layout

# EX="08 22 28": the 300/640 px pixel checks and last-frame review shots.
# Needs Chrome; the script starts or reuses Vite and headless Chrome.
web-shots:
	cd web && npm run viz -- shots $(EX)
