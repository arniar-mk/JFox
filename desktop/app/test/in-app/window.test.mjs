// The UI window in real Electron: the macOS window buttons inside the corner the UI
// reserves (80 x 40 px), drag regions that leave every control clickable, screenshots of
// four screens taken with webContents.capturePage, the minimum size, the black
// background, and the remembered size and position. Runs inside the app: pnpm test:app.
//
// The window talks to the real backend (milestone M8), which starts with no source: before
// the shots the suite installs jfoxmock and jfoxmock-meta through JFox's own routes (R17,
// R18), so that the screens of MOCK-101 show the title and not a not-found page.
//
// Drag regions are checked by reading the page: the computed -webkit-app-region of every
// element. Electron makes the union of the 'drag' boxes draggable and cuts the 'no-drag'
// boxes out of it, in the order the page paints them. So a control is clickable when
//   - it is 'no-drag' itself wherever a drag box of an ancestor covers it (app-region is
//     not inherited: a child with 'none' inside a 'drag' header belongs to the header), and
//   - no drag box of another element (a fixed strip, say) paints above it. Paint order is
//     read with document.elementsFromPoint, which skips elements with pointer-events:
//     none, so such a strip is given pointer-events for the instant of the reading.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { restoreWindowState } from '../../dist/window-state.js';
import { BUTTON_INSET, CAPTION, UI_WINDOW_SIZE, WINDOW_CONTROLS } from '../../dist/windows.js';
import { backend, desktopRoot, electron, inPage, installThroughJfox, jfoxSession, parameters, removeEverySource, shell, sleep, until, writeOutput } from './helpers.mjs';

const shotsDir = typeof parameters.shotsDir === 'string' ? parameters.shotsDir : join(desktopRoot, '.tmp', 'shots');
const SCREENS = [
  ['home', '#/'],
  ['title-MOCK-101', '#/title/MOCK-101'],
  ['play-MOCK-101', '#/play/MOCK-101'],
  ['play-local', '#/play/local'],
];

/**
 * Runs in the page: drag boxes, controls, and every control a drag box would swallow.
 *
 * For each control under a drag box the check samples points of the part of the control
 * that is really shown (its box clipped by every scrolling or clipping ancestor) inside
 * the drag box, and decides at each point which region wins, in both orders Chromium has
 * used to collect regions: document order (the last region box in the tree wins) and
 * paint order (the topmost painted region box wins, read with elementsFromPoint while
 * every region element takes pointer events for that instant). A point where the control
 * is not hit at all is covered or clipped there, so it is not a click the drag box takes.
 */
const ANALYSE = String.raw`(() => {
  const regionOf = (element) => {
    const style = getComputedStyle(element);
    return style.getPropertyValue('-webkit-app-region') || style.getPropertyValue('app-region') || 'none';
  };
  const box = (r) => ({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.right - r.left), h: Math.round(r.bottom - r.top) });
  const shown = (element) => {
    const r = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return r.width > 0 && r.height > 0 && style.display !== 'none' && style.visibility !== 'hidden' && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  };
  const describe = (element) => element.tagName.toLowerCase() + (element.id ? '#' + element.id : '') + (element.classList.length ? '.' + [...element.classList].slice(0, 2).join('.') : '') + (element.getAttribute('aria-label') ? '[' + element.getAttribute('aria-label') + ']' : '');
  const intersect = (a, b) => {
    const left = Math.max(a.left, b.left), right = Math.min(a.right, b.right), top = Math.max(a.top, b.top), bottom = Math.min(a.bottom, b.bottom);
    return right - left >= 1 && bottom - top >= 1 ? { left, right, top, bottom } : null;
  };
  /** The part of an element's box that is not clipped away by an ancestor (or the viewport). */
  const visibleRect = (element) => {
    let rect = intersect(element.getBoundingClientRect(), { left: 0, top: 0, right: innerWidth, bottom: innerHeight });
    for (let parent = element.parentElement; rect && parent && parent !== document.documentElement; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (style.overflowX !== 'visible' || style.overflowY !== 'visible' || style.clipPath !== 'none' || style.contain.includes('paint')) rect = intersect(rect, parent.getBoundingClientRect());
    }
    return rect;
  };
  const all = [...document.querySelectorAll('*')];
  const regions = all.filter((element) => regionOf(element) !== 'none');
  const drags = regions.filter((element) => regionOf(element) === 'drag' && shown(element));
  const selector = 'a[href], button, input, select, textarea, summary, label[for], [role="button"], [role="slider"], [role="tab"], [role="link"], [role="checkbox"], [role="switch"], [role="menuitem"], [role="option"], [tabindex="0"], video[controls]';
  const controls = [...document.querySelectorAll(selector)].filter((element) => shown(element) && getComputedStyle(element).pointerEvents !== 'none' && !element.closest('[inert]'));

  // Every region element takes pointer events while the points are read (restored below).
  const saved = regions.map((element) => [element, element.style.getPropertyValue('pointer-events'), element.style.getPropertyPriority('pointer-events')]);
  const stackAt = (x, y) => {
    for (const [element] of saved) element.style.setProperty('pointer-events', 'auto', 'important');
    const withRegions = document.elementsFromPoint(x, y);
    for (const [element, value, priority] of saved) value ? element.style.setProperty('pointer-events', value, priority) : element.style.removeProperty('pointer-events');
    return { withRegions, plain: document.elementsFromPoint(x, y) };
  };
  const paintWinner = (stack) => stack.find((element) => regionOf(element) !== 'none');
  const treeWinner = (x, y) => {
    let winner = null;
    for (const element of regions) {
      const r = element.getBoundingClientRect();
      if (x < r.left || x >= r.right || y < r.top || y >= r.bottom) continue;
      if (!winner || winner.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) winner = element;
    }
    return winner;
  };

  const swallowed = [];
  const orderDependent = [];
  let inDragArea = 0;
  for (const control of controls) {
    const visible = visibleRect(control);
    if (!visible) continue;
    let covered = false;
    for (const drag of drags) {
      const shared = intersect(visible, drag.getBoundingClientRect());
      if (!shared) continue;
      covered = true;
      const inset = (a, b) => (b - a > 4 ? 2 : (b - a) / 2);
      const xs = [shared.left + inset(shared.left, shared.right), (shared.left + shared.right) / 2, shared.right - inset(shared.left, shared.right)];
      const ys = [shared.top + inset(shared.top, shared.bottom), (shared.top + shared.bottom) / 2, shared.bottom - inset(shared.top, shared.bottom)];
      for (const x of xs) {
        for (const y of ys) {
          const { withRegions, plain } = stackAt(x, y);
          // Not hit here (covered by another element, or clipped): no click to lose.
          if (!plain.some((element) => element === control || control.contains(element))) continue;
          const painted = paintWinner(withRegions);
          const tree = treeWinner(x, y);
          const paintDrag = painted ? regionOf(painted) === 'drag' : false;
          const treeDrag = tree ? regionOf(tree) === 'drag' : false;
          const finding = { control: describe(control), box: box(visible), at: [Math.round(x), Math.round(y)], paintOrder: painted ? describe(painted) + ' ' + regionOf(painted) : 'none', documentOrder: tree ? describe(tree) + ' ' + regionOf(tree) : 'none' };
          if (paintDrag && treeDrag) swallowed.push(finding);
          else if (paintDrag || treeDrag) orderDependent.push(finding);
        }
      }
    }
    if (covered) inDragArea++;
  }
  const dedupe = (list) => [...new Map(list.map((item) => [item.control + ' ' + item.paintOrder + ' ' + item.documentOrder, item])).values()];
  const corner = { w: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--window-controls-w')) || 0, h: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--window-controls-h')) || 0 };
  const end = { w: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--window-controls-end-w')) || 0, h: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--window-controls-end-h')) || 0 };
  const corners = [{ left: 0, top: 0, right: corner.w, bottom: corner.h }, { left: innerWidth - end.w, top: 0, right: innerWidth, bottom: end.h }];
  const inCorner = controls.filter((control) => { const v = visibleRect(control); return v && corners.some((one) => intersect(v, one)); }).map((control) => ({ control: describe(control), box: box(visibleRect(control)) }));
  const notNoDrag = controls.filter((control) => regionOf(control) !== 'no-drag').map(describe);
  return {
    hash: location.hash,
    shell: document.documentElement.dataset.shell ?? null,
    platform: document.documentElement.dataset.platform ?? null,
    corner,
    dragBoxes: drags.map((element) => ({ element: describe(element), box: box(element.getBoundingClientRect()), pointerEvents: getComputedStyle(element).pointerEvents })),
    noDragElements: regions.length - drags.length,
    controls: controls.length,
    controlsInDragAreas: inDragArea,
    controlsNotNoDrag: notNoDrag,
    swallowed: dedupe(swallowed),
    orderDependent: dedupe(orderDependent),
    controlsInButtonCorner: inCorner,
  };
})()`;

describe('the UI window in Electron', () => {
  let ui;

  test('it shows the UI build of apps/ui on a black background with the minimum size of the desktop layout', async () => {
    ui = shell.ui;
    assert.ok(ui && !ui.isDestroyed());
    assert.equal(await backend().files.uiState(), 'ui-build', 'apps/ui/dist exists (run `pnpm build` at the repository root)');
    assert.deepEqual(ui.getMinimumSize(), [UI_WINDOW_SIZE.minWidth, UI_WINDOW_SIZE.minHeight]);
    assert.equal(ui.getBackgroundColor().toLowerCase(), '#000000');
    await until(() => !ui.webContents.isLoading(), { label: 'the UI to load' });
    const root = await inPage(ui, "({ shell: document.documentElement.dataset.shell ?? null, platform: document.documentElement.dataset.platform ?? null, w: getComputedStyle(document.documentElement).getPropertyValue('--window-controls-w').trim(), h: getComputedStyle(document.documentElement).getPropertyValue('--window-controls-h').trim() })");
    assert.deepEqual([root.shell, root.platform], ['desktop', process.platform]);
    if (process.platform === 'darwin') assert.deepEqual([root.w, root.h], [WINDOW_CONTROLS.width + 'px', WINDOW_CONTROLS.height + 'px']);
  });

  test('Windows: the window buttons fill the ' + CAPTION.width + ' x ' + CAPTION.height + ' px corner the UI keeps free at the top right, and there is no menu bar', { skip: process.platform !== 'win32' ? 'Windows only' : false }, async () => {
    const corner = await inPage(ui, `(() => { const style = getComputedStyle(document.documentElement); const overlay = navigator.windowControlsOverlay;
      return { w: style.getPropertyValue('--window-controls-end-w').trim(), h: style.getPropertyValue('--window-controls-end-h').trim(), left: style.getPropertyValue('--window-controls-w').trim(),
        visible: overlay?.visible ?? false, rect: overlay?.getTitlebarAreaRect().toJSON() ?? null, width: innerWidth }; })()`);
    console.log('# window buttons: ' + JSON.stringify(corner));
    writeOutput('window-buttons.json', corner);
    assert.deepEqual([corner.w, corner.h, corner.left], [CAPTION.width + 'px', CAPTION.height + 'px', '0px']);
    assert.ok(corner.visible, 'the overlay API is on');
    // What is left of the title bar ends where the buttons begin.
    assert.ok(corner.width - corner.rect.right <= CAPTION.width && corner.width - corner.rect.right > CAPTION.width / 2, JSON.stringify(corner));
    assert.ok(corner.rect.height <= CAPTION.height, JSON.stringify(corner));
    assert.equal(ui.isMenuBarVisible(), false);
  });

  test('macOS: the window buttons sit inside the ' + WINDOW_CONTROLS.width + ' x ' + WINDOW_CONTROLS.height + ' px corner the UI reserves', { skip: process.platform !== 'darwin' ? 'macOS only' : false }, async () => {
    assert.deepEqual(ui.getWindowButtonPosition(), { ...BUTTON_INSET });
    // The Window Controls Overlay API reports the area beside the buttons: it starts where
    // the button group (plus the same margin on its right as on its left) ends, and is as
    // high as the group plus its margins. That is Electron's own measurement of the buttons.
    const overlay = await inPage(ui, 'navigator.windowControlsOverlay ? { visible: navigator.windowControlsOverlay.visible, rect: navigator.windowControlsOverlay.getTitlebarAreaRect().toJSON() } : null');
    assert.ok(overlay?.visible, 'the overlay API is on');
    const buttons = { left: BUTTON_INSET.x, top: BUTTON_INSET.y, right: overlay.rect.x - BUTTON_INSET.x, bottom: overlay.rect.height - BUTTON_INSET.y };
    const report = { position: ui.getWindowButtonPosition(), overlay: overlay.rect, buttons: { ...buttons, width: buttons.right - buttons.left, height: buttons.bottom - buttons.top }, reserved: WINDOW_CONTROLS };
    writeOutput('window-buttons.json', report);
    console.log('# window buttons: x ' + buttons.left + '-' + buttons.right + ', y ' + buttons.top + '-' + buttons.bottom + ' px; reserved corner ' + WINDOW_CONTROLS.width + ' x ' + WINDOW_CONTROLS.height + ' px');
    assert.ok(buttons.right - buttons.left >= 40 && buttons.bottom - buttons.top >= 10, 'a plausible size for three buttons: ' + JSON.stringify(report.buttons));
    assert.ok(buttons.left >= 0 && buttons.top >= 0 && buttons.right <= WINDOW_CONTROLS.width && buttons.bottom <= WINDOW_CONTROLS.height, JSON.stringify(report));
    // Centred in the height of the corner.
    assert.ok(Math.abs(buttons.top - (WINDOW_CONTROLS.height - buttons.bottom)) <= 1);
  });

  test('the mock sources the screens show are installed through JFox\'s routes', async () => {
    const api = jfoxSession();
    await removeEverySource(api);
    const { installed } = await installThroughJfox(api, ['jfoxmock', 'jfoxmock-meta']);
    assert.deepEqual(installed.sources.map((source) => source.id), ['jfoxmock', 'jfoxmock-meta']);
    // What the shots show: the sources' latest on Home, and MOCK-101 with its details.
    assert.equal((await api.get('/api/v1/jfox/home?kind=live-action')).json.latest[0]?.id, 'MOCK-101');
    assert.equal((await api.get('/api/v1/jfox/titles/MOCK-101')).json.title.name.ja, 'カラーバーの午後');
    await inPage(ui, 'location.reload(); true');
    await until(() => !ui.webContents.isLoading(), { label: 'the UI to load again' });
  });

  test('control experiment: the check does find a button under a drag strip, and a button cut out of one', async () => {
    await inPage(ui, "location.hash = '#/'; true");
    await until(() => inPage(ui, "Boolean(document.querySelector('main')?.children.length)"), { label: 'home' });
    // A probe of this test's own, added to the page for one reading and removed again.
    await inPage(
      ui,
      `(() => {
        const probe = document.createElement('div');
        probe.id = 'jfox-drag-probe';
        const swallowed = Object.assign(document.createElement('button'), { id: 'probe-under-strip', textContent: 'a' });
        swallowed.style.cssText = 'position:fixed;left:300px;top:300px;width:120px;height:40px;z-index:2147483600';
        const strip = document.createElement('div');
        strip.style.cssText = 'position:fixed;left:280px;top:290px;width:200px;height:60px;-webkit-app-region:drag;pointer-events:none;z-index:2147483601';
        const handle = document.createElement('div');
        handle.style.cssText = 'position:fixed;left:600px;top:300px;width:200px;height:60px;-webkit-app-region:drag;z-index:2147483600';
        const free = Object.assign(document.createElement('button'), { id: 'probe-cut-out', textContent: 'b' });
        free.style.cssText = 'margin:10px;width:120px;height:40px';
        handle.append(free);
        probe.append(swallowed, strip, handle);
        document.body.append(probe);
        return true;
      })()`,
    );
    let analysis;
    try {
      analysis = await inPage(ui, ANALYSE);
    } finally {
      await inPage(ui, "document.getElementById('jfox-drag-probe')?.remove(); true");
    }
    assert.ok(analysis.swallowed.some((finding) => finding.control === 'button#probe-under-strip'), JSON.stringify(analysis.swallowed));
    assert.ok(!analysis.swallowed.some((finding) => finding.control === 'button#probe-cut-out'), 'a no-drag button inside a drag box is clickable');
    assert.ok(!analysis.orderDependent.some((finding) => finding.control === 'button#probe-cut-out'));
  });

  for (const [name, hash] of SCREENS) {
    test('screen ' + hash + ': no control is swallowed by a drag region, nothing sits under the window buttons, screenshot', async () => {
      await inPage(ui, 'location.hash = ' + JSON.stringify(hash) + '; true');
      await until(() => inPage(ui, 'location.hash === ' + JSON.stringify(hash) + " && document.readyState === 'complete' && Boolean(document.querySelector('main')?.children.length)"), { label: 'screen ' + hash });
      await inPage(ui, 'document.fonts.ready.then(() => true)');
      // Entrance transitions and the backdrop settle.
      await sleep(1800);
      const analysis = await inPage(ui, ANALYSE);
      writeOutput('drag-' + name + '.json', analysis);
      const image = await ui.webContents.capturePage();
      assert.ok(!image.isEmpty(), 'capturePage returned an image');
      const file = join(shotsDir, name + '.png');
      mkdirSync(shotsDir, { recursive: true });
      writeFileSync(file, image.toPNG());
      const size = image.getSize();
      console.log('# ' + hash + ': ' + analysis.dragBoxes.length + ' drag boxes, ' + analysis.controls + ' controls (' + analysis.controlsInDragAreas + ' under a drag box, ' + analysis.controlsNotNoDrag.length + ' not no-drag), swallowed ' + analysis.swallowed.length + ', depends on region order ' + analysis.orderDependent.length + ', under the window buttons ' + analysis.controlsInButtonCorner.length + ' -> ' + file + ' (' + size.width + ' x ' + size.height + ')');
      for (const finding of analysis.orderDependent) console.log('#   order-dependent: ' + JSON.stringify(finding));
      assert.equal(analysis.shell, 'desktop');
      assert.ok(analysis.dragBoxes.length > 0, 'the screen can be dragged by something');
      assert.deepEqual(analysis.controlsNotNoDrag, [], 'controls whose own app-region is not no-drag');
      assert.deepEqual(analysis.swallowed, [], 'controls a drag region would swallow');
      assert.deepEqual(analysis.orderDependent, [], 'controls a drag region would swallow in one of the two region orders');
      assert.deepEqual(analysis.controlsInButtonCorner, [], 'controls under the window buttons');
    });
  }

  test('the size and place of the window are remembered across windows', async () => {
    const area = electron.screen.getPrimaryDisplay().workArea;
    // Smaller than the screen, which on a build server may be 1024 x 768: a window is never
    // restored larger than that, and one that fills it could be the default size as well.
    const wanted = { x: area.x + 140, y: area.y + 120, width: Math.min(1280, area.width - 40), height: Math.min(820, area.height - 40) };
    ui.setBounds(wanted);
    await sleep(900);
    const saved = JSON.parse(readFileSync(shell.paths.windowState, 'utf8'));
    assert.deepEqual({ x: saved.x, y: saved.y, width: saved.width, height: saved.height }, wanted);
    assert.deepEqual([saved.maximized, saved.fullscreen], [false, false]);
    // Close the window, as a user would; the next window opens where this one was.
    const closed = new Promise((resolve) => ui.once('closed', resolve));
    ui.close();
    await closed;
    const next = await shell.showUi();
    assert.notEqual(next, ui);
    assert.deepEqual(next.getBounds(), wanted);
    ui = next;
    // Back to the default size for whatever runs next.
    ui.setBounds({ x: area.x + 40, y: area.y + 40, width: UI_WINDOW_SIZE.defaultWidth, height: UI_WINDOW_SIZE.defaultHeight });
    await sleep(600);
  });

  test('a remembered place that is on no display is dropped; the size never goes below the minimum', () => {
    const areas = [{ x: 0, y: 0, width: 1512, height: 944 }];
    assert.deepEqual(restoreWindowState({ x: 5000, y: 3000, width: 1300, height: 800 }, UI_WINDOW_SIZE, areas), { width: 1300, height: 800, maximized: false, fullscreen: false });
    assert.deepEqual(restoreWindowState({ x: 10, y: 20, width: 300, height: 200, maximized: true }, UI_WINDOW_SIZE, areas), { x: 10, y: 20, width: 960, height: 600, maximized: true, fullscreen: false });
    assert.deepEqual(restoreWindowState({ x: 0, y: 0, width: 9000, height: 9000 }, UI_WINDOW_SIZE, areas), { x: 0, y: 0, width: 1512, height: 944, maximized: false, fullscreen: false });
    assert.deepEqual(restoreWindowState('nonsense', UI_WINDOW_SIZE, areas), { width: 1440, height: 900, maximized: false, fullscreen: false });
  });
});
