import { h } from './dom';
import type { RbxDocument, RbxNode } from '../parser/model';

function proxyUrl(asset: string | null): string | null {
  if (!asset) return null;
  const m = asset.match(/rbxassetid:\/\/(\d+)/i);
  if (m) return `/api/roblox-asset?id=${m[1]}`;
  if (/^https?:\/\//i.test(asset) || asset.startsWith('data:')) return asset;
  const m2 = asset.match(/^(\d+)$/);
  if (m2) return `/api/roblox-asset?id=${m2[1]}`;
  return null;
}

function udim2ToCss(pos: any, size: any, _parentW: number, _parentH: number): { left: string; top: string; width: string; height: string } {
  const xScale = pos?.x?.scale ?? 0;
  const xOffset = pos?.x?.offset ?? 0;
  const yScale = pos?.y?.scale ?? 0;
  const yOffset = pos?.y?.offset ?? 0;
  const wScale = size?.x?.scale ?? 0;
  const wOffset = size?.x?.offset ?? 0;
  const hScale = size?.y?.scale ?? 0;
  const hOffset = size?.y?.offset ?? 0;
  // Use calc() for mixed scale+offset.
  const left = `calc(${xScale * 100}% + ${xOffset}px)`;
  const top = `calc(${yScale * 100}% + ${yOffset}px)`;
  const width = wScale > 0 && wOffset === 0 ? `${wScale * 100}%` : wOffset > 0 && wScale === 0 ? `${wOffset}px` : `calc(${wScale * 100}% + ${wOffset}px)`;
  const height = hScale > 0 && hOffset === 0 ? `${hScale * 100}%` : hOffset > 0 && hScale === 0 ? `${hOffset}px` : `calc(${hScale * 100}% + ${hOffset}px)`;
  return { left, top, width, height };
}

function colorToCss(c: any): string {
  if (Array.isArray(c) && c.length >= 3) {
    return `rgb(${Math.round(c[0] * 255)}, ${Math.round(c[1] * 255)}, ${Math.round(c[2] * 255)})`;
  }
  if (typeof c === 'number') {
    const r = (c >> 16) & 0xff;
    const g = (c >> 8) & 0xff;
    const b = c & 0xff;
    return `rgb(${r}, ${g}, ${b})`;
  }
  return '#ffffff';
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
  const thickness = Number((stroke.props as any).Thickness ?? 1);
  const color = colorToCss((stroke.props as any).Color);
  const trans = Number((stroke.props as any).Transparency ?? 0);
  el.style.border = `${thickness}px solid ${color}`;
  if (trans > 0) el.style.opacity = String(1 - trans);
}

function applyPadding(el: HTMLElement, node: RbxNode): void {
  const pad = node.children.find((c) => c.className === 'UIPadding');
  if (!pad) return;
  const pt = (pad.props as any).PaddingTop?.offset ?? 0;
  const pb = (pad.props as any).PaddingBottom?.offset ?? 0;
  const pl = (pad.props as any).PaddingLeft?.offset ?? 0;
  const pr = (pad.props as any).PaddingRight?.offset ?? 0;
  el.style.padding = `${pt}px ${pr}px ${pb}px ${pl}px`;
}

function applyGradient(el: HTMLElement, node: RbxNode): void {
  const grad = node.children.find((c) => c.className === 'UIGradient');
  if (!grad) return;
  // Basic: apply rotation color from Color (ColorSequence not parsed fully).
  const rot = Number((grad.props as any).Rotation ?? 0);
  el.style.transform = `rotate(${rot}deg)`;
}

function applyLayout(el: HTMLElement, node: RbxNode, _renderChild: (c: RbxNode, parent: HTMLElement) => void): void {
  const list = node.children.find((c) => c.className === 'UIListLayout');
  if (list) {
    el.dataset.layout = 'list';
    el.style.display = 'flex';
    const fillDir = Number((list.props as any).FillDirection ?? 0);
    el.style.flexDirection = fillDir === 1 ? 'column' : 'row';
    const halign = Number((list.props as any).HorizontalAlignment ?? 1);
    const valign = Number((list.props as any).VerticalAlignment ?? 1);
    el.style.justifyContent = valign === 0 ? 'flex-start' : valign === 2 ? 'flex-end' : 'center';
    el.style.alignItems = halign === 0 ? 'flex-start' : halign === 2 ? 'flex-end' : 'center';
    const padding = (list.props as any).Padding?.offset ?? 0;
    el.style.gap = `${padding}px`;
    el.style.flexWrap = (list.props as any).Wraps === true ? 'wrap' : 'nowrap';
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
}

export function renderStarterGui(doc: RbxDocument, container: HTMLElement): void {
  container.querySelectorAll('.startergui-layer').forEach((e) => e.remove());
  // Find StarterGui service node.
  let starterGui: RbxNode | null = null;
  const walk = (n: RbxNode, cb: (n: RbxNode) => void) => {
    cb(n);
    for (const c of n.children) walk(c, cb);
  };
  walk(doc.root, (n) => {
    if (!starterGui && n.className === 'StarterGui') starterGui = n;
  });
  if (!starterGui) return;
  const sg0 = starterGui as RbxNode;

  const screenGuis: RbxNode[] = [];
  for (const c of sg0.children) {
    if (c.className === 'ScreenGui') screenGuis.push(c);
  }

  for (const sg of screenGuis) {
    if ((sg.props as any).Enabled === false) continue;
    const layer = h('div', 'startergui-layer');
    layer.style.position = 'fixed';
    layer.style.inset = '0';
    layer.style.overflow = 'hidden';
    layer.style.pointerEvents = 'none';
    layer.style.zIndex = String(((sg.props as any).DisplayOrder ?? 0) + 10);
    container.appendChild(layer);

    const renderNode = (node: RbxNode, parent: HTMLElement): void => {
      if (node.className === 'ScreenGui') {
        for (const c of node.children) renderNode(c, parent);
        return;
      }
      if (node.className === 'UICorner' || node.className === 'UIStroke' || node.className === 'UIPadding' ||
          node.className === 'UIListLayout' || node.className === 'UIGridLayout' || node.className === 'UIGradient' ||
          node.className === 'UIAspectRatioConstraint' || node.className === 'UISizeConstraint' ||
          node.className === 'UIPadding') return;

      const isFrame = node.className === 'Frame' || node.className === 'ScrollingFrame';
      const isImage = node.className === 'ImageLabel' || node.className === 'ImageButton';
      const isText = node.className === 'TextLabel' || node.className === 'TextButton' || node.className === 'TextBox';
      const isButton = node.className === 'TextButton' || node.className === 'ImageButton';

      const el = document.createElement(isImage ? 'img' : isText ? (node.className === 'TextBox' ? 'input' : 'div') : 'div');
      el.className = `sg-${node.className}`;
      el.style.position = (parent as any)?.dataset?.layout ? 'relative' : 'absolute';
      const pos = (node.props as any).Position;
      const size = (node.props as any).Size;
      const css = udim2ToCss(pos, size, parent.clientWidth || window.innerWidth, parent.clientHeight || window.innerHeight);
      const inLayout = !!(parent as any)?.dataset?.layout;
      if (!inLayout) {
        el.style.left = css.left;
        el.style.top = css.top;
      } else {
        el.style.left = 'auto';
        el.style.top = 'auto';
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

      if (isFrame || isImage) {
        const bg = (node.props as any).BackgroundColor3;
        const bt = Number((node.props as any).BackgroundTransparency ?? 0);
        if (bt < 1) {
          el.style.backgroundColor = colorToCss(bg ?? [1, 1, 1]);
          if (bt > 0) el.style.opacity = String(1 - bt);
        } else {
          el.style.backgroundColor = 'transparent';
        }
      }

      applyCorner(el, node);
      applyStroke(el, node);
      applyPadding(el, node);
      applyGradient(el, node);

      if (isImage) {
        const imgEl = el as HTMLImageElement;
        const url = proxyUrl((node.props as any).Image);
        if (url) imgEl.src = url;
        const ic = (node.props as any).ImageColor3;
        if (ic) imgEl.style.filter = 'none';
        const it = Number((node.props as any).ImageTransparency ?? 0);
        if (it > 0) imgEl.style.opacity = String(1 - it);
        imgEl.style.objectFit = 'fill';
      }

      if (isText) {
        const text = (node.props as any).Text ?? '';
        el.textContent = String(text);
        const tc = (node.props as any).TextColor3;
        if (tc) el.style.color = colorToCss(tc);
        const tt = Number((node.props as any).TextTransparency ?? 0);
        if (tt > 0) el.style.opacity = String(1 - tt);
        const ts = Number((node.props as any).TextSize ?? 14);
        el.style.fontSize = `${ts}px`;
        const scaled = (node.props as any).TextScaled === true;
        el.dataset.textScaled = scaled ? '1' : '0';
        el.dataset.isText = '1';
        el.style.lineHeight = '1';
        if (scaled) el.style.fontSize = '100%';
        el.style.fontFamily = 'Arial, Helvetica, sans-serif';
        const xalign = Number((node.props as any).TextXAlignment ?? 2);
        el.style.textAlign = xalign === 0 ? 'left' : xalign === 1 ? 'right' : 'center';
        const yalign = Number((node.props as any).TextYAlignment ?? 1);
        el.style.verticalAlign = yalign === 0 ? 'top' : yalign === 1 ? 'bottom' : 'middle';
        if ((node.props as any).TextWrapped === true) el.style.whiteSpace = 'normal';
        else el.style.whiteSpace = 'nowrap';
        el.style.overflow = 'hidden';
        // Keep long labels inside the screen on small viewports.
        el.style.maxWidth = '100%';
      }

      if (node.className === 'ScrollingFrame') {
        el.style.overflowY = 'auto';
        el.style.overflowX = 'hidden';
        el.style.pointerEvents = 'auto';
        el.style.touchAction = 'pan-y';
      }

      if ((node.props as any).ClipsDescendants === true) el.style.overflow = 'hidden';

      if (isButton) {
        el.style.pointerEvents = 'auto';
        el.style.cursor = 'pointer';
      }

      applyLayout(el, node, renderNode);

      // Render children.
      for (const child of node.children) {
        renderNode(child, el);
      }

      parent.appendChild(el);
    };

    for (const c of sg.children) renderNode(c, layer);
    makeResponsive(layer);
  }
}

/** Keeps a ScreenGui inside the viewport and stops text from being cut off. */
function makeResponsive(layer: HTMLElement): void {
  const bounds = layer.getBoundingClientRect();
  const elements = Array.from(layer.querySelectorAll<HTMLElement>('*'));
  const narrow = bounds.width < 700;
  // Panels built from screen percentages become too small to read on a phone.
  // Give narrow containers a usable width before the text is fitted.
  if (narrow) {
    for (const el of elements) {
      if (el.parentElement !== layer) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.width < 120 && rect.height > 24) {
        el.style.width = `min(44vw, ${Math.round(Math.max(120, rect.width * 2.4))}px)`;
      }
    }
  }
  for (const el of elements) {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const inLayout = el.parentElement?.dataset.layout === 'list' || el.parentElement?.dataset.layout === 'grid';
    // Nudge elements that hang off an edge back on screen.
    if (!inLayout) {
      if (rect.left < bounds.left) el.style.marginLeft = `${Math.round(bounds.left - rect.left)}px`;
      if (rect.top < bounds.top) el.style.marginTop = `${Math.round(bounds.top - rect.top)}px`;
      if (rect.right > bounds.right) {
        el.style.maxWidth = `${Math.max(8, Math.round(rect.width - (rect.right - bounds.right)))}px`;
      }
      if (rect.bottom > bounds.bottom) {
        el.style.maxHeight = `${Math.max(8, Math.round(rect.height - (rect.bottom - bounds.bottom)))}px`;
      }
    }
    if (el.dataset.isText !== '1') continue;

    // Very short rows (a list built for a desktop viewport) get a usable
    // minimum height so the words stay readable on a phone.
    if (inLayout && el.parentElement?.dataset.layout === 'list' && rect.height < 16) {
      el.style.minHeight = '16px';
    }

    // Roblox TextScaled shrinks the text until it fits its box.
    const width = el.clientWidth || rect.width;
    const height = el.clientHeight || rect.height;
    const text = el.textContent ?? '';
    if (el.dataset.textScaled === '1') {
      const byHeight = height * 0.9;
      const byWidth = width / (Math.max(1, text.length) * 0.55);
      const size = Math.max(8, Math.min(byHeight, byWidth, 96));
      el.style.fontSize = `${size.toFixed(1)}px`;
    } else if (height < 12) {
      el.style.fontSize = `${Math.max(9, height * 0.85)}px`;
    }
  }
}
