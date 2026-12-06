// Renders the repository's Markdown (READMEs and solution write-ups) with
// links rewritten for the site: exercise folders become in-app routes, files
// of the open exercise open in the editor, and anything else goes to GitHub.
import { exerciseById, site } from "./data.ts";
import { renderMarkdownCore, type DocContext } from "./markdownCore.ts";

export { linesFromAttr, stripHomePreamble, stripLeadingSpoiler, wrapCodeLines, type DocContext } from "./markdownCore.ts";

export function renderMarkdown(src: string, ctx: DocContext): string {
  return renderMarkdownCore(src, ctx, {
    hasExercise: (id) => exerciseById.has(id),
    repoUrl: site.repoUrl,
    commit: site.commit,
  });
}
