import type { RbxDocument, RbxNode } from '../parser/model';

export interface StarterGuiOptions {
  /** Called with the button label when a TextButton/ImageButton is clicked. */
  onButton?: (label: string) => void;
  /** Filled with node -> rendered element for map GUI binding. */
  elementMap?: Map<RbxNode, HTMLElement>;
}

/** Roblox asset ids go through our proxy; a raw URL would fail CORS. */
export function proxyUrl(asset: string | null): string | null {
  if (!asset) return null;
  const m = asset.match(/rbxassetid:\/\/(\d+)/i);
  if (m) return `/api/roblox-asset?id=${m[1]}`;
  if (asset.startsWith('data:')) return asset;
  const idMatch = asset.match(/[?&]id=(\d+)/i);
  if (/^https?:\/\//i.test(asset)) {
    return idMatch ? `/api/roblox-asset?id=${idMatch[1]}` : null;
  }
  if (/^\d+$/.test(asset.trim())) return `/api/roblox-asset?id=${asset.trim()}`;
  return null;
}

export function udim2ToCss(
  pos: any,
  size: any,
): { left: string; top: string; width: string; height: string } {
  const xScale = pos?.x?.scale ?? 0;
  const xOffset = pos?.x?.offset ?? 0;
  const yScale = pos?.y?.scale ?? 0;
  const yOffset = pos?.y?.offset ?? 0;
  const wScale = size?.x?.scale ?? 0;
  const wOffset = size?.x?.offset ?? 0;
  const hScale = size?.y?.scale ?? 0;
  const hOffset = size?.y?.offset ?? 0;
  const left = `calc(${xScale * 100}% + ${xOffset}px)`;
  const top = `calc(${yScale * 100}% + ${yOffset}px)`;
  const width =
    wScale > 0 && wOffset === 0
      ? `${wScale * 100}%`
      : wOffset > 0 && wScale === 0
        ? `${wOffset}px`
        : `calc(${wScale * 100}% + ${wOffset}px)`;
  const height =
    hScale > 0 && hOffset === 0
      ? `${hScale * 100}%`
      : hOffset > 0 && hScale === 0
        ? `${hOffset}px`
        : `calc(${hScale * 100}% + ${hOffset}px)`;
  return { left, top, width, height };
}

function rgbOf(c: any): [number, number, number] {
  if (Array.isArray(c) && c.length >= 3) {
    return [
      Math.round(Math.min(1, Math.max(0, c[0])) * 255),
      Math.round(Math.min(1, Math.max(0, c[1])) * 255),
      Math.round(Math.min(1, Math.max(0, c[2])) * 255),
    ];
  }
  if (typeof c === 'number') return [(c >> 16) & 0xff, (c >> 8) & 0xff, c & 0xff];
  return [255, 255, 255];
}

/** Colours carry their own alpha: opacity on the element erased the children. */
function rgba(c: any, alpha: number): string {
  const [r, g, b] = rgbOf(c);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

function applyCorner(el: HTMLElement, node: RbxNode): void {
  const corner = node.children.find((c) => c.className === 'UICorner');
  if (!corner) return;
  const r = (corner.props as any).CornerRadius;
  const scale = r?.scale ?? 0;
  const offset = r?.offset ?? 0;
  if (scale > 0) el.style.borderRadius = `${scale * 50}%`;
  else if (offset > 0) el.style.borderRadius = `${offset}px`;
}

function applyStroke(el: HTMLElement, node: RbxNode): void {
  const stroke = node.children.find((c) => c.className === 'UIStroke');
  if (!stroke) return;
  const thickness = Math.max(1, Number((stroke.props as any).Thickness ?? 1));
  const color = (stroke.props as any).Color;
  const trans = Number((stroke.props as any).Transparency ?? 0);
  el.style.border = `${thickness}px solid ${rgba(color ?? [1, 1, 1], 1 - trans)}`;
}

function applyPadding(el: HTMLElement, node: RbxNode): void {
  const pad = node.children.find((c) => c.className === 'UIPadding');
  if (!pad) return;
  const side = (prop: any): string => {
    const scale = Number(prop?.scale ?? 0);
    const offset = Number(prop?.offset ?? 0);
    if (scale === 0) return `${offset}px`;
    return `calc(${scale * 100}% + ${offset}px)`;
  };
  const p = pad.props as any;
  el.style.padding = `${side(p.PaddingTop)} ${side(p.PaddingRight)} ${side(p.PaddingBottom)} ${side(p.PaddingLeft)}`;
}

function colorSequenceToStops(sequence: any): string[] | null {
  if (!Array.isArray(sequence) || sequence.length === 0) return null;
  const points = sequence
    .map((p: any) => ({ time: Number(p?.time ?? 0), color: rgbOf(p?.color) }))
    .sort((a: any, b: any) => a.time - b.time);
  return points.map(
    (p: any) => `rgba(${p.color[0]}, ${p.color[1]}, ${p.color[2]}, 1) ${Math.round(p.time * 100)}%`,
  );
}

export function applyGradient(el: HTMLElement, node: RbxNode): void {
  const grad = node.children.find((c) => c.className === 'UIGradient');
  if (!grad) return;
  const props = grad.props as any;
  const stops = colorSequenceToStops(props.Color);
  if (!stops) return;
  const rot = Number(props.Rotation ?? 0);
  // Roblox 0deg runs left to right; CSS 90deg does the same.
  el.style.backgroundImage = `linear-gradient(${rot + 90}deg, ${stops.join(', ')})`;
  el.style.transform = el.style.transform || '';
}

export function applyLayout(el: HTMLElement, node: RbxNode): void {
  const list = node.children.find((c) => c.className === 'UIListLayout');
  if (list) {
    el.dataset.layout = 'list';
    el.style.display = 'flex';
    const props = list.props as any;
    const row = Number(props.FillDirection ?? 0) === 0;
    el.style.flexDirection = row ? 'row' : 'column';
    const halign = Number(props.HorizontalAlignment ?? 1);
    const valign = Number(props.VerticalAlignment ?? 1);
    // In a row the horizontal alignment is the main axis; in a column the
    // vertical one is. The axes were swapped before.
    const just = row ? halign : valign;
    const align = row ? valign : halign;
    el.style.justifyContent = just === 0 ? 'flex-start' : just === 2 ? 'flex-end' : 'center';
    el.style.alignItems = align === 0 ? 'flex-start' : align === 2 ? 'flex-end' : 'center';
    const padding = Number(props.Padding?.offset ?? 0);
    el.style.gap = `${padding}px`;
    el.style.flexWrap = props.Wraps === true ? 'wrap' : 'nowrap';
  }
  const grid = node.children.find((c) => c.className === 'UIGridLayout');
  if (grid) {
    el.dataset.layout = 'grid';
    el.style.display = 'grid';
    const cellSize = (grid.props as any).CellSize;
    if (cellSize) {
      const w = cellSize.x?.offset ?? 100;
      const h = cellSize.y?.offset ?? 100;
      el.style.gridTemplateColumns = `repeat(auto-fill, ${w}px)`;
      el.style.gridAutoRows = `${h}px`;
    }
    const gap = (grid.props as any).CellPadding;
    if (gap) el.style.gap = `${gap.x?.offset ?? 0}px ${gap.y?.offset ?? 0}px`;
  }
  const aspect = node.children.find((c) => c.className === 'UIAspectRatioConstraint');
  if (aspect) {
    const ratio = Number((aspect.props as any).AspectRatio ?? 1);
    if (Number.isFinite(ratio) && ratio > 0) el.style.aspectRatio = String(ratio);
  }
  const limit = node.children.find((c) => c.className === 'UISizeConstraint');
  if (limit) {
    const max = (limit.props as any).MaxSize;
    const min = (limit.props as any).MinSize;
    if (max) {
      if (max.x) el.style.maxWidth = `${max.x}px`;
      if (max.y) el.style.maxHeight = `${max.y}px`;
    }
    if (min) {
      if (min.x) el.style.minWidth = `${min.x}px`;
      if (min.y) el.style.minHeight = `${min.y}px`;
    }
  }
}

const NON_VISUAL = new Set([
  'UICorner',
  'UIStroke',
  'UIPadding',
  'UIListLayout',
  'UIGridLayout',
  'UIGradient',
  'UIAspectRatioConstraint',
  'UISizeConstraint',
  'UITextSizeConstraint',
  'UIScale',
  'UIPageLayout',
]);

export function renderStarterGui(
  doc: RbxDocument,
  container: HTMLElement,
  options: StarterGuiOptions = {},
): void {
  container.querySelectorAll('.startergui-layer').forEach((e) => e.remove());
  const screenGuis: RbxNode[] = [];
  const collectScreens = (n: RbxNode): void => {
    if (n.className === 'StarterGui') {
      for (const c of n.children) if (c.className === 'ScreenGui') screenGuis.push(c);
      return;
    }
    if (n.className === 'Model' && n.name === 'gui') {
      for (const c of n.children) if (c.className === 'ScreenGui') screenGuis.push(c);
      return;
    }
    for (const c of n.children) collectScreens(c);
  };
  collectScreens(doc.root);
  if (screenGuis.length === 0) return;

  const SKIP_SCREENS = new Set(['CollarRequestUI', 'ServerRequestUI']);
  const layers: HTMLElement[] = [];

  for (const sg of screenGuis) {
    if (sg.className !== 'ScreenGui') continue;
    if (SKIP_SCREENS.has(sg.name)) continue;
    const layer = document.createElement('div');
    layer.className = 'startergui-layer';
    layer.style.position = 'fixed';
    layer.style.inset = '0';
    layer.style.overflow = 'hidden';
    layer.style.pointerEvents = 'none';
    // Clamp the order: a map GUI must never cover the app's own controls.
    const order = Number((sg.props as any).DisplayOrder ?? 0);
    const safeOrder = Number.isFinite(order) ? Math.max(0, Math.min(20, order)) : 0;
    layer.style.zIndex = String(50 + safeOrder);
    // Disabled screens stay in the DOM so scripts can enable them later.
    if ((sg.props as any).Enabled === false) layer.style.display = 'none';
    container.appendChild(layer);
    layers.push(layer);
    options.elementMap?.set(sg, layer);

    const renderNode = (node: RbxNode, parent: HTMLElement): void => {
      if (node.className === 'ScreenGui') {
        const wrapper = document.createElement('div');
        wrapper.className = 'sg-screen';
        wrapper.style.position = 'absolute';
        wrapper.style.inset = '0';
        wrapper.style.pointerEvents = 'none';
        options.elementMap?.set(node, wrapper);
        for (const c of node.children) renderNode(c, wrapper);
        parent.appendChild(wrapper);
        return;
      }
      if (NON_VISUAL.has(node.className)) return;

      const isImage = node.className === 'ImageLabel' || node.className === 'ImageButton';
      const isTextBox = node.className === 'TextBox';
      const isText = node.className === 'TextLabel' || node.className === 'TextButton' || isTextBox;
      const isButton = node.className === 'TextButton' || node.className === 'ImageButton';
      const isFrame = node.className === 'Frame' || node.className === 'ScrollingFrame';

      // ImageLabel as <img> swallowed every child label/icon, so the image is
      // now a background layer inside a container.
      const tag = isTextBox ? 'input' : 'div';
      const el = document.createElement(tag);
      el.className = `sg-${node.className}`;
      if (isButton) {
        el.setAttribute('role', 'button');
        el.tabIndex = 0;
      }

      const inLayout = !!parent.dataset.layout;
      el.style.position = inLayout ? 'relative' : 'absolute';
      const css = udim2ToCss((node.props as any).Position, (node.props as any).Size);
      if (!inLayout) {
        el.style.left = css.left;
        el.style.top = css.top;
      }
      el.style.width = css.width;
      el.style.height = css.height;

      const anchor = (node.props as any).AnchorPoint;
      if (Array.isArray(anchor)) {
        el.style.transformOrigin = `${anchor[0] * 100}% ${anchor[1] * 100}%`;
        el.style.transform = `translate(${-anchor[0] * 100}%, ${-anchor[1] * 100}%)`;
      }

      if ((node.props as any).Visible === false) el.style.display = 'none';
      if ((node.props as any).ZIndex) el.style.zIndex = String((node.props as any).ZIndex);

      // Background applies to frames, images AND text objects. Buttons used to
      // show up as bare words because text nodes never got a background.
      const props = node.props as any;
      const bg = props.BackgroundColor3;
      const bgAlpha = 1 - Number(props.BackgroundTransparency ?? 0);
      if (isFrame || isImage || isText) {
        el.style.backgroundColor = bgAlpha > 0.001 ? rgba(bg ?? [1, 1, 1], bgAlpha) : 'transparent';
      }
      const borderPixels = Number(props.BorderSizePixel ?? 1);
      if (borderPixels > 0) {
        const borderAlpha = 1 - Number(props.BackgroundTransparency ?? 0);
        el.style.border = `${Math.min(3, borderPixels)}px solid ${rgba(
          props.BorderColor3 ?? bg ?? [0, 0, 0],
          borderAlpha,
        )}`;
      } else {
        el.style.border = 'none';
      }

      applyCorner(el, node);
      applyStroke(el, node);
      applyPadding(el, node);
      applyGradient(el, node);

      if (isImage) {
        const url = proxyUrl(props.Image);
        if (url) {
          const img = document.createElement('img');
          img.src = url;
          img.alt = '';
          const it = 1 - Number(props.ImageTransparency ?? 0);
          img.style.opacity = String(it);
          const ic = props.ImageColor3;
          if (ic) img.style.filter = `drop-shadow(0 0 0 ${rgba(ic, 1)})`;
          img.style.position = 'absolute';
          img.style.inset = '0';
          img.style.width = '100%';
          img.style.height = '100%';
          img.style.objectFit = 'fill';
          img.style.pointerEvents = 'none';
          img.draggable = false;
          el.appendChild(img);
        }
      }

      if (isTextBox) {
        const input = el as HTMLInputElement;
        input.value = String(props.Text ?? '');
        const ph = String(props.PlaceholderText ?? '');
        if (ph) input.placeholder = ph;
        input.style.pointerEvents = 'auto';
        input.style.border = 'none';
      } else if (isText) {
        el.textContent = String(props.Text ?? '');
      }
      if (isText) {
        const txt = String(props.Text ?? '');
        if (/discord/i.test(txt)) el.style.display = 'none';
        if (txt === 'DISC') el.style.display = 'none';
      }
      if (node.className === 'ImageButton' && node.name === 'Disc') el.style.display = 'none';

      if (isText) {
        el.style.color = rgba(props.TextColor3 ?? [0, 0, 0], 1 - Number(props.TextTransparency ?? 0));
        const ts = Number(props.TextSize ?? 14);
        el.style.fontSize = `${ts}px`;
        el.style.fontFamily = 'Arial, Helvetica, sans-serif';
        el.style.lineHeight = '1.1';
        el.style.overflow = 'hidden';
        el.style.display = 'flex';
        const xalign = Number(props.TextXAlignment ?? 2);
        const yalign = Number(props.TextYAlignment ?? 1);
        el.style.justifyContent = xalign === 0 ? 'flex-start' : xalign === 1 ? 'flex-end' : 'center';
        // 0 = Top, 1 = Center, 2 = Bottom. Center was mapped to bottom before.
        el.style.alignItems = yalign === 0 ? 'flex-start' : yalign === 2 ? 'flex-end' : 'center';
        el.style.textAlign = xalign === 0 ? 'left' : xalign === 1 ? 'right' : 'center';
        el.style.whiteSpace = props.TextWrapped === true ? 'normal' : 'nowrap';
        el.style.wordBreak = 'break-word';
        el.dataset.textScaled = props.TextScaled === true ? '1' : '0';
        el.dataset.isText = '1';
        if (props.TextScaled === true) el.style.fontSize = '';
        // Text sits in a flex box, so wrap it in a span for vertical centring.
        if (!isTextBox && el.textContent) {
          const span = document.createElement('span');
          span.textContent = el.textContent;
          span.style.width = '100%';
          span.style.overflow = 'hidden';
          span.style.textOverflow = 'ellipsis';
          span.style.whiteSpace = el.style.whiteSpace;
          span.style.textAlign = el.style.textAlign;
          span.style.fontFamily = 'inherit';
          el.textContent = '';
          el.appendChild(span);
        }
      }

      if (node.className === 'ScrollingFrame') {
        el.style.overflowY = 'auto';
        el.style.overflowX = 'hidden';
        el.style.pointerEvents = 'auto';
        el.style.touchAction = 'pan-y';
        // CanvasSize is the scroll content size, not the frame size. Using it
        // as min-height stretched the list past the bottom of the screen.
      }

      if (props.ClipsDescendants === true) el.style.overflow = 'hidden';

      if (isButton) {
        // Many maps ship fully transparent buttons. A bare word is not a
        // usable control, so give those a subtle Roblox-style surface.
        if (bgAlpha < 0.02) {
          el.style.backgroundColor = 'rgba(20, 24, 32, 0.55)';
          el.style.borderRadius = el.style.borderRadius || '4px';
          el.style.padding = el.style.padding || '0 6px';
          if (!node.children.some((c) => c.className === 'UIStroke')) {
            el.style.border = '1px solid rgba(255, 255, 255, 0.22)';
          }
        }
        el.style.pointerEvents = 'auto';
        el.style.cursor = 'pointer';
        el.addEventListener('click', () => {
          const label = String(props.Text ?? node.name ?? '');
          options.onButton?.(label);
        });
      }

      // Hide Discord/outfit junk after all styling, so display:flex above cannot override it.
      if (isText) {
        const txt = String(props.Text ?? '');
        if (/discord/i.test(txt) || txt === 'DISC') el.style.display = 'none';
      }
      if (node.className === 'ImageButton' && node.name === 'Disc') el.style.display = 'none';

      applyLayout(el, node);

      for (const child of node.children) renderNode(child, el);

      options.elementMap?.set(node, el);
      parent.appendChild(el);
    };

    for (const c of sg.children) renderNode(c, layer);
  }

  for (const layer of layers) makeResponsive(layer);

  if (!(renderStarterGui as any).resizeBound) {
    (renderStarterGui as any).resizeBound = true;
    let timer = 0;
    const relayout = (): void => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        document.querySelectorAll<HTMLElement>('.startergui-layer').forEach((layer) => makeResponsive(layer));
      }, 150);
    };
    window.addEventListener('resize', relayout);
    window.addEventListener('orientationchange', relayout);
  }
}

/**
 * Keeps a ScreenGui inside the viewport and stops text from being cut off.
 * Runs again on resize, and clears its own previous tweaks first so repeated
 * passes do not add margins twice.
 */
function makeResponsive(layer: HTMLElement): void {
  if (layer.style.display === 'none') return;
  const elements = Array.from(layer.querySelectorAll<HTMLElement>('*'));
  for (const el of elements) {
    if (el.dataset.sgKeep === '1') continue;
    if (el.dataset.sgTweaked === '1') {
      el.style.marginLeft = '';
      el.style.marginTop = '';
      el.style.maxWidth = '';
      el.style.maxHeight = '';
      el.dataset.sgTweaked = '0';
    }
  }

  const bounds = layer.getBoundingClientRect();
  if (bounds.width <= 0 || bounds.height <= 0) return;
  const narrow = bounds.width < 700;
  // Touch controls own the bottom strip. Map panels shrink to stay above it.
  const touch = document.body.classList.contains('is-touch');
  const controlBand = touch ? (bounds.width < 720 ? 190 : 165) : 0;

  // Screen-percentage panels become too small to read on a phone.
  if (narrow) {
    for (const el of Array.from(layer.children) as HTMLElement[]) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.width < 130 && rect.height > 24) {
        el.style.width = `min(46vw, ${Math.round(Math.max(130, rect.width * 2.4))}px)`;
      }
    }
  }

  for (const el of elements) {
    if (el.dataset.sgKeep === '1') continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const inLayout = !!el.parentElement?.dataset.layout;
    if (!inLayout) {
      let dirty = false;
      if (rect.left < bounds.left) {
        el.style.marginLeft = `${Math.round(bounds.left - rect.left)}px`;
        dirty = true;
      }
      if (rect.top < bounds.top) {
        el.style.marginTop = `${Math.round(bounds.top - rect.top)}px`;
        dirty = true;
      }
      if (rect.right > bounds.right) {
        el.style.maxWidth = `${Math.max(16, Math.round(rect.width - (rect.right - bounds.right)))}px`;
        dirty = true;
      }
      if (rect.bottom > bounds.bottom) {
        el.style.maxHeight = `${Math.max(16, Math.round(rect.height - (rect.bottom - bounds.bottom)))}px`;
        dirty = true;
      }
      if (controlBand > 0 && el.parentElement === layer && rect.height > 48) {
        const limit = bounds.bottom - controlBand;
        const overflow = Math.round(rect.bottom - limit);
        if (overflow > 0) {
          // Clip the panel above the controls. Scrolling frames stay usable.
          el.style.maxHeight = `${Math.max(64, Math.round(rect.height - overflow))}px`;
          dirty = true;
        }
      }
      if (dirty) el.dataset.sgTweaked = '1';
    }
    if (el.dataset.isText !== '1') continue;

    if (inLayout && el.parentElement?.dataset.layout === 'list' && rect.height < 16) {
      el.style.minHeight = '16px';
    }

    const width = el.clientWidth || rect.width;
    const height = el.clientHeight || rect.height;
    const span = el.firstElementChild as HTMLElement | null;
    const text = (span ?? el).textContent ?? '';
    const target = span ?? el;
    if (el.dataset.textScaled === '1') {
      const byHeight = height * 0.72;
      const byWidth = width / (Math.max(1, text.length) * 0.63);
      target.style.fontSize = `${Math.max(8, Math.min(byHeight, byWidth, 96)).toFixed(1)}px`;
    } else if (height < 12) {
      target.style.fontSize = `${Math.max(9, height * 0.8)}px`;
    } else {
      // A fixed TextSize can be taller than its row. Fit it instead of
      // letting the glyphs touch the border.
      const current = parseFloat(target.style.fontSize || '0');
      const fit = Math.min(height * 0.72, width / (Math.max(1, text.length) * 0.62));
      if (current > fit) target.style.fontSize = `${Math.max(8, fit).toFixed(1)}px`;
    }
  }
}
