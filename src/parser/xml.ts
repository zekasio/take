import { createNode, type CFrameValue, type RbxDocument, type RbxNode } from './model';

/**
 * Tolerant XML reader for .rbxlx / .rbxmx files.
 * Written by hand so the parser also runs in Node (unit tests) without a DOM.
 */
export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
};

export function decodeEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, code: string) => {
    if (code.startsWith('#x') || code.startsWith('#X')) {
      const n = parseInt(code.slice(2), 16);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    if (code.startsWith('#')) {
      const n = parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[code] ?? m;
  });
}

export function parseXml(source: string): XmlNode {
  const root: XmlNode = { name: '#document', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  let i = 0;
  const len = source.length;

  const pushText = (text: string): void => {
    if (!text) return;
    const current = stack[stack.length - 1]!;
    current.text += decodeEntities(text);
  };

  while (i < len) {
    const lt = source.indexOf('<', i);
    if (lt < 0) {
      pushText(source.slice(i));
      break;
    }
    if (lt > i) pushText(source.slice(i, lt));

    if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt + 4);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    if (source.startsWith('<![CDATA[', lt)) {
      const end = source.indexOf(']]>', lt + 9);
      if (end < 0) break;
      pushText(source.slice(lt + 9, end));
      i = end + 3;
      continue;
    }
    if (source.startsWith('<?', lt) || source.startsWith('<!', lt)) {
      const end = source.indexOf('>', lt + 2);
      if (end < 0) break;
      i = end + 1;
      continue;
    }

    const end = source.indexOf('>', lt);
    if (end < 0) break;
    const rawTag = source.slice(lt + 1, end).trim();
    i = end + 1;

    if (rawTag.startsWith('/')) {
      const name = rawTag.slice(1).trim();
      // Close the nearest matching node to stay tolerant of bad nesting.
      for (let s = stack.length - 1; s > 0; s--) {
        if (stack[s]!.name === name) {
          stack.length = s;
          break;
        }
      }
      continue;
    }

    const selfClosing = rawTag.endsWith('/');
    const body = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const space = body.search(/\s/);
    const name = space === -1 ? body : body.slice(0, space);
    const attrs: Record<string, string> = {};
    if (space !== -1) {
      const attrSource = body.slice(space);
      const re = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(attrSource))) {
        attrs[m[1]!] = decodeEntities(m[3] ?? m[4] ?? '');
      }
    }
    const node: XmlNode = { name, attrs, children: [], text: '' };
    stack[stack.length - 1]!.children.push(node);
    if (!selfClosing) stack.push(node);
  }

  return root;
}

function parseNumberList(text: string): number[] {
  return text
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n));
}

function parseCfrane(nums: number[]): CFrameValue {
  // Position first, then the nine rotation values, row major.
  const position: [number, number, number] = [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0];
  const rotation = nums.length >= 12 ? nums.slice(3, 12) : [1, 0, 0, 0, 1, 0, 0, 0, 1];
  return { position, rotation };
}

/**
 * Values of a property, whether the writer put them in the text
 * (`1, 2, 3`) or in child tags (`<X>1</X><Y>2</Y>...`). Roblox Studio and
 * Lune use child tags, so reading only the text left every part at the origin
 * and every animation pose at zero rotation.
 */
function propNumbers(prop?: XmlNode): number[] {
  if (!prop) return [];
  const inline = parseNumberList(prop.text);
  if (inline.length > 0) return inline;
  const out: number[] = [];
  for (const child of prop.children) {
    out.push(...parseNumberList(child.text));
  }
  return out;
}

function parseColor(nums: number[]): [number, number, number] {
  if (nums.length === 1) {
    // Color3uint8 packed integer form used by some .rbxlx writers.
    const packed = Math.max(0, Math.floor(nums[0]!));
    return [((packed >> 16) & 0xff) / 255, ((packed >> 8) & 0xff) / 255, (packed & 0xff) / 255];
  }
  if (nums.length === 0) return [0, 0, 0];
  const [a = 0, b = 0, c = 0] = nums;
  const normalized = nums.length >= 3 && a <= 1 && b <= 1 && c <= 1;
  if (normalized) return [a, b, c];
  return [a / 255, b / 255, c / 255];
}

const COLOR_NAME_TO_INDEX: Record<string, number> = {
  'Bright red': 21,
  'Bright blue': 23,
  'Bright yellow': 24,
  'Bright green': 37,
  'Really black': 1003,
  White: 1001,
  Black: 1018,
  Grey: 1002,
  'Medium stone grey': 194,
  'Dark stone grey': 199,
};

function parseProperty(tag: string, prop: XmlNode): unknown {
  const t = prop.text.trim();
  switch (tag) {
    case 'bool':
      return t === 'true' || t === '1';
    case 'int':
    case 'int64':
    case 'token':
    case 'Enum':
      return Number(t) || 0;
    case 'float':
    case 'double':
      return Number(t) || 0;
    case 'string':
    case 'ProtectedString':
    case 'Content':
    case 'BinaryString':
      return decodeEntities(prop.text);
    case 'Vector3':
    case 'Vector2':
    case 'Vector2int16':
    case 'Vector3int16': {
      const nums = propNumbers(prop);
      return tag.startsWith('Vector2') ? nums.slice(0, 2) : nums.slice(0, 3);
    }
    case 'Color3':
    case 'Color3uint8':
      return parseColor(propNumbers(prop));
    case 'CoordinateFrame':
      return parseCfrane(propNumbers(prop));
    case 'BrickColor': {
      const numeric = Number(t);
      if (Number.isFinite(numeric) && numeric > 0) return numeric;
      return COLOR_NAME_TO_INDEX[t] ?? 194;
    }
    case 'NumberRange': {
      const nums = propNumbers(prop);
      return [nums[0] ?? 0, nums[1] ?? nums[0] ?? 0];
    }
    case 'UDim2': {
      const nums = propNumbers(prop);
      return {
        x: { scale: nums[0] ?? 0, offset: nums[1] ?? 0 },
        y: { scale: nums[2] ?? 0, offset: nums[3] ?? 0 },
      };
    }
    case 'UDim': {
      const nums = propNumbers(prop);
      return { scale: nums[0] ?? 0, offset: nums[1] ?? 0 };
    }
    case 'Rect': {
      const nums = propNumbers(prop);
      return { min: [nums[0] ?? 0, nums[1] ?? 0], max: [nums[2] ?? 0, nums[3] ?? 0] };
    }
    default:
      return t;
  }
}

export function xmlToDocument(xml: XmlNode, sourceName = 'map.rbxlx'): RbxDocument {
  const warnings: string[] = [];
  const docRoot = xml.children.find((c) => c.name === 'roblox') ?? xml.children[0] ?? xml;
  const itemRoots = docRoot.children.filter((c) => c.name === 'Item');

  const convert = (item: XmlNode): RbxNode => {
    const className = item.attrs.class ?? 'Unknown';
    const node = createNode(className);
    const propsNode = item.children.find((c) => c.name === 'Properties');
    if (propsNode) {
      for (const prop of propsNode.children) {
        const name = prop.attrs.name;
        if (!name) continue;
        try {
          node.props[name] = parseProperty(prop.name, prop);
          if (prop.name === 'BrickColor' && typeof node.props[name] === 'number') {
            const idx = node.props[name] as number;
            node.props[name] = BRICK_INDEX_TABLE(idx);
          }
        } catch (e) {
          warnings.push(`${className}.${name} okunamadı: ${(e as Error).message}`);
        }
      }
    }
    node.name = typeof node.props.Name === 'string' ? (node.props.Name as string) : className;
    for (const child of item.children) {
      if (child.name === 'Item') node.children.push(convert(child));
    }
    return node;
  };

  const root = createNode('DataModel', 'DataModel');
  for (const item of itemRoots) root.children.push(convert(item));
  if (root.children.length === 0) warnings.push('XML dosyasında hiç Item bulunamadı.');
  return { root, warnings, source: sourceName };
}

function BRICK_INDEX_TABLE(index: number): [number, number, number] {
  const palette: Record<number, [number, number, number]> = {
    21: [0.768, 0.156, 0.11],
    23: [0.05, 0.411, 0.674],
    24: [0.96, 0.803, 0.188],
    37: [0.345, 0.69, 0.207],
    194: [0.639, 0.635, 0.647],
    199: [0.388, 0.372, 0.384],
    1001: [0.972, 0.972, 0.972],
    1002: [0.803, 0.803, 0.803],
    1003: [0.067, 0.067, 0.067],
    1018: [0, 0, 0],
  };
  return palette[index] ?? [0.639, 0.635, 0.647];
}

export function parseXmlDocument(source: string, sourceName = 'map.rbxlx'): RbxDocument {
  return xmlToDocument(parseXml(source), sourceName);
}
