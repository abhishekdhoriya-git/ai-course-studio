import { createElement, type ComponentType } from "react";
import type { z } from "zod";
import { PROP_SCHEMAS, type ComponentId } from "../catalog/props.js";
import { CardsRow } from "./graphics/CardsRow.js";
import { Fallback } from "./graphics/Fallback.js";
import { LowerThird, StatementLines, TitleKinetic } from "./graphics/TextScenes.js";
import { NestedRings } from "./graphics/NestedRings.js";
import { Presenter } from "./presenter/Presenter.js";

export type LayerComponentProps<K extends ComponentId> = z.infer<(typeof PROP_SCHEMAS)[K]>;
export type Registry = { [K in ComponentId]: ComponentType<LayerComponentProps<K>> };

function fallbackFor<K extends ComponentId>(componentId: K): ComponentType<LayerComponentProps<K>> {
  return (props: LayerComponentProps<K>) => createElement(Fallback, { componentId, props: props as unknown as Record<string, unknown> });
}

/**
 * componentId -> component. Each component receives its already-validated props (see catalog/props.ts) and renders
 * inside a Sequence, so useCurrentFrame() is layer-local; use useGlobalFrame() for the absolute frame.
 * Replace a fallbackFor(...) entry with the real component to ship it.
 */
export const registry: Registry = {
  presenter: Presenter,
  "title-kinetic": TitleKinetic,
  "statement-lines": StatementLines,
  "cards-row": CardsRow,
  "node-diagram": fallbackFor("node-diagram"),
  "nested-rings": NestedRings,
  "lower-third": LowerThird,
};
