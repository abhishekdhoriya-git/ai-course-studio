import type { ComponentType } from "react";
import type { z } from "zod";
import { PROP_SCHEMAS, type ComponentId } from "../catalog/props.js";
import { CardsRow } from "./graphics/CardsRow.js";
import { LowerThird, StatementLines, TitleKinetic } from "./graphics/TextScenes.js";
import { NestedRings } from "./graphics/NestedRings.js";
import { NodeDiagram } from "./graphics/NodeDiagram.js";
import { Presenter } from "./presenter/Presenter.js";

export type LayerComponentProps<K extends ComponentId> = z.infer<(typeof PROP_SCHEMAS)[K]>;
export type Registry = { [K in ComponentId]: ComponentType<LayerComponentProps<K>> };

/**
 * componentId -> component. Each component receives its already-validated props (see catalog/props.ts) and renders
 * inside a Sequence, so useCurrentFrame() is layer-local; use useGlobalFrame() for the absolute frame.
 * Every id has a real component; `graphics/Fallback.tsx` is the stand-in for a future id that has none yet.
 */
export const registry: Registry = {
  presenter: Presenter,
  "title-kinetic": TitleKinetic,
  "statement-lines": StatementLines,
  "cards-row": CardsRow,
  "node-diagram": NodeDiagram,
  "nested-rings": NestedRings,
  "lower-third": LowerThird,
};
