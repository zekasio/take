import type { RbxDocument, RbxNode } from '../parser/model';
import type { Engine } from '../engine/engine';

export function bindMapGui(doc: RbxDocument, elementMap: Map<RbxNode, HTMLElement>, engine: Engine): void {

  const rendered = (pred: (n: RbxNode) => boolean): { node: RbxNode; el: HTMLElement } | null => {
    for (const [node, el] of elementMap) if (pred(node)) return { node, el };
    return null;
  };
  const renderedList = (pred: (n: RbxNode) => boolean): { node: RbxNode; el: HTMLElement }[] => {
    const out: { node: RbxNode; el: HTMLElement }[] = [];
    for (const [node, el] of elementMap) if (pred(node)) out.push({ node, el });
    return out;
  };
  const el = (node: RbxNode | null): HTMLElement | null => (node ? elementMap.get(node) ?? null : null);
  const keep = (node: RbxNode | null): void => {
    const e = el(node);
    if (e) e.dataset.sgKeep = '1';
  };

  // Main frame toggle (">" button).
  const mainRendered = rendered((n) => n.className === 'Frame' && n.name === 'Main');
  const mainFrameNode = mainRendered?.node ?? null;
  const mainFrameEl = mainRendered?.el ?? null;
  const gtRendered = rendered((n) => n.className === 'TextButton' && String(n.props.Text ?? '') === '>');
  const gtBtnEl = gtRendered?.el ?? null;

  if (mainFrameEl && gtBtnEl) {
    keep(mainFrameNode);
    // Initial state matches Mode(Pos1): hidden, ">".
    mainFrameEl.style.left = 'calc(100% + 0px)';
    gtBtnEl.textContent = '>';
    let visible = false;
    gtBtnEl.addEventListener('click', () => {
      visible = !visible;
      mainFrameEl.style.left = visible ? 'calc(90% + 0px)' : 'calc(100% + 0px)';
      gtBtnEl.textContent = visible ? '<' : '>';
    });
  }

  // Nested Animations panel.
  const nestedAnimRendered = rendered((n) => n.className === 'ScreenGui' && n.name === 'Animations');
  const nestedAnimScreenNode = nestedAnimRendered?.node ?? null;
  const nestedAnimWrapper = nestedAnimRendered?.el ?? null;
  void nestedAnimScreenNode;
  const animImgRendered = rendered((n) => n.className === 'ImageButton' && n.name === 'Animations');
  const animImgBtnNode = animImgRendered?.node ?? null;
  const animImgBtnEl = animImgRendered?.el ?? null;
  void animImgBtnNode;
  let panelOpen = false;
  if (nestedAnimWrapper) {
    nestedAnimWrapper.style.display = panelOpen ? 'block' : 'none';
  }
  if (animImgBtnEl) {
    animImgBtnEl.addEventListener('click', () => {
      panelOpen = !panelOpen;
      if (nestedAnimWrapper) nestedAnimWrapper.style.display = panelOpen ? 'block' : 'none';
    });
  }

  // Menu1 toggle (More Animations).
  const menu1RenderedList = renderedList((n) => n.className === 'Frame' && n.name === 'Menu1');
  const menu1Nodes = menu1RenderedList.map((r) => r.node);
  const menu1El = menu1RenderedList.length ? menu1RenderedList[0].el : null;
  const menuControlRendered = rendered((n) => n.className === 'TextButton' && n.name === 'MenuControl');
  const menuControlBtnNode = menuControlRendered?.node ?? null;
  const menuControlBtnEl = menuControlRendered?.el ?? null;
  void menuControlBtnNode;
  if (menu1El) keep(menu1Nodes[0]);
  if (menuControlBtnEl && menu1El) {
    let menuOpen = false;
    menuControlBtnEl.addEventListener('click', () => {
      menuOpen = !menuOpen;
      menu1El.style.height = menuOpen ? '90px' : '0px';
    });
  }

  // Female / Male lists.
  const femaleListRendered = renderedList((n) => n.className === 'ScrollingFrame' && n.name === 'Female');
  const maleListRendered = renderedList((n) => n.className === 'ScrollingFrame' && n.name === 'Male');
  const femaleListNodes = femaleListRendered.map((r) => r.node);
  const maleListNodes = maleListRendered.map((r) => r.node);
  const femaleListEl = femaleListRendered.length ? femaleListRendered[0].el : null;
  const maleListEl = maleListRendered.length ? maleListRendered[0].el : null;
  if (femaleListEl) {
    keep(femaleListNodes[0]);
    femaleListEl.style.top = '-100%';
  }
  if (maleListEl) {
    keep(maleListNodes[0]);
    maleListEl.style.top = '-100%';
  }

  const femaleBtnRendered = rendered((n) => n.className === 'TextButton' && n.name === 'Female' && String(n.props.Text ?? '') === 'Female');
  const maleBtnRendered = rendered((n) => n.className === 'TextButton' && n.name === 'Male' && String(n.props.Text ?? '') === 'Male');
  const femaleBtnNode = femaleBtnRendered?.node ?? null;
  const maleBtnNode = maleBtnRendered?.node ?? null;
  const femaleBtnEl = femaleBtnRendered?.el ?? null;
  const maleBtnEl = maleBtnRendered?.el ?? null;
  void femaleBtnNode; void maleBtnNode;
  if (femaleBtnEl && femaleListEl) {
    femaleBtnEl.addEventListener('click', () => {
      femaleListEl.style.top = '20%';
      if (menu1El) menu1El.style.height = '0px';
    });
  }
  if (maleBtnEl && maleListEl) {
    maleBtnEl.addEventListener('click', () => {
      maleListEl.style.top = '20%';
      if (menu1El) menu1El.style.height = '0px';
    });
  }

  // Cancel buttons close their own list.
  const cancelRendered = renderedList((n) => n.className === 'TextButton' && String(n.props.Text ?? '') === 'Cancel');
  for (const { el: cEl } of cancelRendered) {
    if (!cEl) continue;
    cEl.addEventListener('click', () => {
      if (femaleListEl && cEl.parentElement === femaleListEl) femaleListEl.style.top = '-100%';
      if (maleListEl && cEl.parentElement === maleListEl) maleListEl.style.top = '-100%';
    });
  }

  // Speed cycle.
  const speedBtnRendered = renderedList((n) => n.className === 'TextButton' && String(n.props.Text ?? '') === 'Button');
  const speedBtnNodes = speedBtnRendered.map((r) => r.node);
  const speedBtnEl = speedBtnRendered.length ? speedBtnRendered[0].el : null;
  void speedBtnNodes;
  const speedFrameRendered = renderedList((n) => n.className === 'Frame' && n.name === 'Speed');
  const speedFrameNodes = speedFrameRendered.map((r) => r.node);
  const speedFrameEl = speedFrameRendered.length ? speedFrameRendered[0].el : null;
  if (speedFrameEl) keep(speedFrameNodes[0]);
  let currentRate = 3;
  let currentEmoteName: string | null = null;
  if (speedBtnEl) {
    speedBtnEl.textContent = 'NORMAL';
    speedBtnEl.addEventListener('click', () => {
      if (speedBtnEl.textContent === 'NORMAL') {
        currentRate = 5;
        speedBtnEl.textContent = 'FAST';
      } else if (speedBtnEl.textContent === 'FAST') {
        currentRate = 10;
        speedBtnEl.textContent = 'SUPERFAST';
      } else {
        currentRate = 3;
        speedBtnEl.textContent = 'NORMAL';
      }
      if (currentEmoteName) {
        engine.stopAnimation();
        engine.playAnimation(currentEmoteName, currentRate);
      }
    });
  }

  // Emote buttons (have AnimRef ObjectValue).
  const emoteBtnRendered = renderedList((n) => n.className === 'TextButton' && n.children.some((c) => c.className === 'ObjectValue' && c.name === 'AnimRef'));
  const emoteBtnNodes = emoteBtnRendered.map((r) => r.node);
  void emoteBtnNodes;
  for (const { node: btnNode, el: btnEl } of emoteBtnRendered) {
    if (!btnEl) continue;
    let srcName: string | null = null;
    if (femaleListEl && btnEl.parentElement === femaleListEl) srcName = `FemaleAnimations/${btnNode.name}`;
    else if (maleListEl && btnEl.parentElement === maleListEl) srcName = `MaleAnimations/${btnNode.name}`;
    else srcName = `Animations/${btnNode.name}`;
    btnEl.addEventListener('click', () => {
      if (!srcName) return;
      if (currentEmoteName === srcName) {
        engine.stopAnimation();
        currentEmoteName = null;
      } else if (engine.playAnimation(srcName, currentRate)) {
        currentEmoteName = srcName;
      }
    });
  }

  // Colors toggle.
  const openColorsRendered = rendered((n) => n.className === 'TextButton' && String(n.props.Text ?? '') === 'Open Colors');
  const openColorsBtnNodes = openColorsRendered ? [openColorsRendered.node] : [];
  void openColorsBtnNodes;
  const colorsFrameRendered = renderedList((n) => n.className === 'ScrollingFrame' && n.name === 'Colors');
  const colorsFrameNodes = colorsFrameRendered.map((r) => r.node);
  const colorsFrameEl = colorsFrameRendered.length ? colorsFrameRendered[0].el : null;
  if (colorsFrameEl) keep(colorsFrameNodes[0]);
  const openColorsBtnEl = openColorsRendered ? openColorsRendered.el : null;
  if (openColorsBtnEl && colorsFrameEl) {
    let colorsOpen = false;
    openColorsBtnEl.addEventListener('click', () => {
      colorsOpen = !colorsOpen;
      colorsFrameEl.style.display = colorsOpen ? 'block' : 'none';
      openColorsBtnEl.textContent = colorsOpen ? 'Close Colors' : 'Open Colors';
    });
  }

  // Color palette.
  const palette: Record<string, { accent: string; base: string }> = {
    '1': { accent: '#FF69B4', base: '#F8F8F8' },
    '2': { accent: '#F8F8F8', base: '#111111' },
    '3': { accent: '#F5CD30', base: '#111111' },
    '4': { accent: '#00FF00', base: '#F8F8F8' },
    '5': { accent: '#00FFFF', base: '#F8F8F8' },
    '6': { accent: '#AA00AA', base: '#111111' },
  };
  for (const { node: btnNode, el: btnEl } of renderedList((n) => n.className === 'TextButton' && palette[n.name] !== undefined)) {
    if (!btnEl || !colorsFrameEl || btnEl.parentElement !== colorsFrameEl) continue;
    const pal = palette[btnNode.name];
    btnEl.addEventListener('click', () => {
      const cfg = engine.avatarConfig;
      engine.setAvatar({
        ...cfg,
        bodyColors: {
          ...cfg.bodyColors,
          torso: pal.accent,
          leftArm: pal.accent,
          rightArm: pal.accent,
          leftLeg: pal.base,
          rightLeg: pal.base,
        },
      });
    });
  }

  // Sound (clap / STOP).
  const soundNodes: RbxNode[] = [];
  const walkSound = (n: RbxNode): void => { if (n.className === 'Sound') soundNodes.push(n); for (const c of n.children) walkSound(c); };
  walkSound(doc.root);
  let sid = 6208406857;
  if (soundNodes.length) {
    const m = String(soundNodes[0].props.SoundId ?? '').match(/(\d+)/);
    if (m) sid = Number(m[1]);
  }
  const audio = new Audio(`/api/roblox-asset?id=${sid}`);
  const clapRendered = rendered((n) => n.className === 'TextButton' && String(n.props.Text ?? '').includes('clap'));
  const stopRendered = rendered((n) => n.className === 'TextButton' && String(n.props.Text ?? '') === 'STOP');
  const clapEl = clapRendered ? clapRendered.el : null;
  const stopEl = stopRendered ? stopRendered.el : null;
  clapEl?.addEventListener('click', () => {
    void audio.play().catch(() => undefined);
  });
  stopEl?.addEventListener('click', () => {
    audio.pause();
  });

  // Keep animated containers.
  keep(mainFrameNode);
  if (femaleListNodes.length) keep(femaleListNodes[0]);
  if (maleListNodes.length) keep(maleListNodes[0]);
  if (menu1Nodes.length) keep(menu1Nodes[0]);
  if (colorsFrameNodes.length) keep(colorsFrameNodes[0]);
}