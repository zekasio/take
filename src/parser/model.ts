/** Shared instance tree produced by both the binary and the XML loaders. */

export interface CFrameValue {
  position: [number, number, number];
  /** Row major 3x3 rotation matrix. */
  rotation: number[];
}

export type RbxValue =
  | string
  | number
  | boolean
  | [number, number, number]
  | CFrameValue
  | null
  | undefined;

export interface RbxNode {
  className: string;
  name: string;
  props: Record<string, unknown>;
  children: RbxNode[];
}

export interface RbxDocument {
  root: RbxNode;
  warnings: string[];
  source: string;
}

export function createNode(className: string, name = className): RbxNode {
  return { className, name, props: {}, children: [] };
}

/** Read the first defined property from a list of candidate names. */
export function readProp<T>(node: RbxNode, ...names: string[]): T | undefined {
  for (const n of names) {
    const v = node.props[n];
    if (v !== undefined && v !== null) return v as T;
  }
  return undefined;
}
