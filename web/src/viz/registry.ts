import type { VizSpec } from "./engine/model.ts";
import fanOutSpec from "./specs/06-fan-out-fan-in.ts";
import singleflightSpec from "./specs/35-singleflight.ts";
import loadSheddingSpec from "./specs/39-load-shedding.ts";

type SpecModule = { default: VizSpec };
type Loader = () => Promise<SpecModule>;

// Bundle the three Home HeroDemo specs statically so the hero never flashes a
// loading placeholder. Exclude them from the glob so Vite emits no mixed
// static/dynamic import warnings.
const staticSpecs: Record<string, VizSpec> = {
  "06-fan-out-fan-in": fanOutSpec,
  "35-singleflight": singleflightSpec,
  "39-load-shedding": loadSheddingSpec,
};

// One lazy chunk per remaining spec file. The glob keeps the list in step with
// the folder, so a new spec needs no registry edit. The `[0-9]` prefix leaves
// _template.ts out. Never build a spec path from a variable, because Vite
// cannot see it and would not emit a chunk.
const modules = import.meta.glob<SpecModule>([
  "./specs/[0-9]*.ts",
  "!./specs/06-fan-out-fan-in.ts",
  "!./specs/35-singleflight.ts",
  "!./specs/39-load-shedding.ts",
]);

const loaders: Record<string, Loader> = {};
for (const [id, spec] of Object.entries(staticSpecs)) {
  loaders[id] = () => Promise.resolve({ default: spec });
}
for (const [path, load] of Object.entries(modules)) {
  loaders[path.slice("./specs/".length, -".ts".length)] = load;
}

export const vizIds = Object.keys(loaders).sort();
export const hasViz = (id: string): boolean => Object.hasOwn(loaders, id);
export const loadViz = (id: string): Loader | undefined => loaders[id];
export const getStaticViz = (id: string): VizSpec | undefined => staticSpecs[id];
