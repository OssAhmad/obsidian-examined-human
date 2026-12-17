// One source of truth for the Stoic coaches and the streak lamp.
// Rendered as animated inline SVG in the app (coach-view.ts) and compiled to Android
// VectorDrawables for widgets and notifications (web-build.mjs).
// Keep to features both targets support: path data, solid fill, stroke, alpha.
// coachShapes() and lampShapes() return shapes back to front, in the order the page layers their parts
// (COACH_LAYERS, LAMP_LAYERS), so native art can paint them as given.

export type CoachId = 'marcus' | 'seneca' | 'epictetus' | 'porcia';
export type Mood = 'calm' | 'cheer' | 'worried' | 'stern' | 'sleepy';
export type Part = 'prop' | 'body' | 'head' | 'eyes' | 'brows' | 'mouth' | 'blush';
export interface Shape { d: string; fill?: string; stroke?: string; width?: number; alpha?: number; part: Part }
export const MOODS: Mood[] = ['calm', 'cheer', 'worried', 'stern', 'sleepy'];
export const COACH_IDS: CoachId[] = ['marcus', 'seneca', 'epictetus', 'porcia'];
/** Face parts, back to front. The page groups them inside the head so CSS can blink and talk. */
export const FACE_PARTS: Part[] = ['blush', 'eyes', 'brows', 'mouth'];
/** How the page stacks a coach, back to front: the prop, then the figure's body, and its head with the face. */
export const COACH_LAYERS: Part[] = ['prop', 'body', 'head', ...FACE_PARTS];
/** How the page stacks a lamp, back to front. */
export const LAMP_LAYERS: LampPart[] = ['glow', 'body', 'flame', 'smoke'];
/** Shapes in painting order, back to front, as the page stacks them; shapes keep their listed order within a
 *  part. A shape whose part has no layer is refused rather than dropped. */
export function stacked<S extends { part: string }>(shapes: S[], layers: readonly string[]): S[] {
  const stray = shapes.find(shape => !layers.includes(shape.part));
  if (stray) throw new Error('Coach art part "' + stray.part + '" has no layer.');
  return layers.flatMap(part => shapes.filter(shape => shape.part === part));
}

const f = (n: number) => +n.toFixed(2);
export function ellipse(cx: number, cy: number, rx: number, ry = rx): string {
  return `M${f(cx - rx)} ${f(cy)}a${f(rx)} ${f(ry)} 0 1 0 ${f(2 * rx)} 0a${f(rx)} ${f(ry)} 0 1 0 ${f(-2 * rx)} 0Z`;
}
/** A pointed leaf from its base point, heading at `deg` (0 = right, 90 = down). */
export function leaf(x: number, y: number, deg: number, length: number, width: number): string {
  const a = deg * Math.PI / 180, dx = Math.cos(a), dy = Math.sin(a), nx = -dy, ny = dx;
  const tx = x + dx * length, ty = y + dy * length, mx = x + dx * length * 0.5, my = y + dy * length * 0.5;
  return `M${f(x)} ${f(y)}Q${f(mx + nx * width)} ${f(my + ny * width)} ${f(tx)} ${f(ty)}Q${f(mx - nx * width)} ${f(my - ny * width)} ${f(x)} ${f(y)}Z`;
}
const curls = (points: Array<[number, number, number]>) => points.map(([x, y, r]) => ellipse(x, y, r)).join('');

interface Palette { skin: string; shade: string; hair: string; hairShade: string; robe: string; robeShade: string; trim: string; ink: string; blush: string }
export interface CoachProfile {
  id: CoachId; name: string; short: string; title: string; palette: Palette;
  /** Background tint for medallions, widget chips and notification accents. */
  accent: string; tint: string;
  /** Tone for scripted lines today and the system prompt of a future LLM coach. */
  persona: string;
}
export const COACHES: Record<CoachId, CoachProfile> = {
  marcus: {
    id: 'marcus', name: 'Marcus Aurelius', short: 'Marcus', title: 'The Emperor',
    palette: { skin: '#EDBF95', shade: '#D49A70', hair: '#7A5232', hairShade: '#5C3B22', robe: '#6C46B5', robeShade: '#54349A', trim: '#E8B84A', ink: '#2A1D14', blush: '#F2907B' },
    accent: '#8E6CD8', tint: '#2A2140',
    persona: 'Marcus Aurelius, Roman emperor writing notes to himself. Warm, steady, duty-minded. Speaks briefly, as if journaling: the obstacle becomes the way, do the next right thing, the day is short. Never shames; reminds the user of their own chosen purpose.',
  },
  seneca: {
    id: 'seneca', name: 'Seneca', short: 'Seneca', title: 'The Statesman',
    palette: { skin: '#E8AE86', shade: '#CC8C64', hair: '#C9C1B6', hairShade: '#A39A8E', robe: '#C2503E', robeShade: '#9C3A2C', trim: '#F4E3C3', ink: '#2B1A12', blush: '#F28B78' },
    accent: '#E07A5F', tint: '#3A1F1B',
    persona: 'Seneca the Younger, letter-writer and statesman. Witty, wry and generous, fond of a good line about time being the one thing we truly own. Teases gently, writes like a friend sending a short letter, and always ends on encouragement.',
  },
  epictetus: {
    id: 'epictetus', name: 'Epictetus', short: 'Epictetus', title: 'The Teacher',
    palette: { skin: '#CF936A', shade: '#B07650', hair: '#3E322B', hairShade: '#2A211C', robe: '#B79D6E', robeShade: '#977F55', trim: '#6E5A3C', ink: '#1F1611', blush: '#E07F68' },
    accent: '#C9A86A', tint: '#2E2A20',
    persona: 'Epictetus, a teacher born enslaved who walked with a crutch and taught freedom of the will. Blunt, funny, practical, a coach who asks pointed questions. Separates what is up to you from what is not, and gets the student moving with one concrete step.',
  },
  porcia: {
    id: 'porcia', name: 'Porcia Catonis', short: 'Porcia', title: 'The Steadfast',
    palette: { skin: '#EDB892', shade: '#D29470', hair: '#3A2519', hairShade: '#21140D', robe: '#2F8F86', robeShade: '#23706A', trim: '#E9C46A', ink: '#2A1A12', blush: '#F08C80' },
    accent: '#3FAE9F', tint: '#15302D',
    persona: 'Porcia Catonis, daughter of Cato the Younger, raised on Stoic philosophy in republican Rome and remembered for composure and for keeping counsel. Warm, plain-spoken and quietly fierce, with dry humour. Treats the user as an equal who can bear hard things, values keeping one\'s word to oneself, and turns resolve into one small action. Never melodramatic, and never refers to her own death or injury.',
  },
};

// ---------- Shared anatomy (200 × 200 canvas, bust facing forward) ----------
const HEAD = { cx: 100, cy: 92, rx: 37, ry: 41 };
function anatomy(p: Palette): Shape[] {
  return [
    { part: 'body', d: 'M26 200C28 164 58 141 100 141C142 141 172 164 174 200Z', fill: p.robe },
    { part: 'body', d: 'M86 122H114L117 147C109 154 91 154 83 147Z', fill: p.shade },
    { part: 'head', d: ellipse(63, 97, 8, 10), fill: p.shade },
    { part: 'head', d: ellipse(137, 97, 8, 10), fill: p.shade },
    { part: 'head', d: ellipse(HEAD.cx, HEAD.cy, HEAD.rx, HEAD.ry), fill: p.skin },
    { part: 'head', d: 'M99 95C95 104 95 109 101 109', stroke: p.shade, width: 3 },
  ];
}
function blush(p: Palette): Shape[] {
  return [{ part: 'blush', d: ellipse(77, 107, 6.5, 4), fill: p.blush, alpha: 0.45 },
    { part: 'blush', d: ellipse(123, 107, 6.5, 4), fill: p.blush, alpha: 0.45 }];
}

/** Eyes, brows and mouth for a mood; `mouthY` lets bearded coaches lift the mouth. */
function face(p: Palette, mood: Mood, brow: string, mouthY = 118): Shape[] {
  const out: Shape[] = [];
  const eye = (x: number) => {
    out.push({ part: 'eyes', d: ellipse(x, 90, 7.5, 8.5), fill: '#FFFDF7' });
    out.push({ part: 'eyes', d: ellipse(x + 1, 91.5, 4.3, 4.8), fill: p.ink });
    out.push({ part: 'eyes', d: ellipse(x + 2.6, 89.4, 1.5), fill: '#FFFFFF' });
  };
  const arc = (x: number, up: boolean) => out.push({ part: 'eyes', d: up ? `M${x - 7} 92Q${x} 83 ${x + 7} 92` : `M${x - 7} 90Q${x} 96 ${x + 7} 90`, stroke: p.ink, width: 3.2 });
  const brows = (l: string, r: string) => out.push({ part: 'brows', d: l, stroke: brow, width: 4 }, { part: 'brows', d: r, stroke: brow, width: 4 });
  const m = mouthY;
  switch (mood) {
    case 'calm':
      eye(86); eye(114);
      brows('M78 77Q86 73 93 76', 'M107 76Q114 73 122 77');
      out.push({ part: 'mouth', d: `M90 ${m}Q100 ${m + 8} 110 ${m}`, stroke: p.ink, width: 3.2 });
      break;
    case 'cheer':
      arc(86, true); arc(114, true);
      brows('M78 74Q86 69 93 73', 'M107 73Q114 69 122 74');
      out.push({ part: 'mouth', d: `M87 ${m - 3}Q100 ${m - 1} 113 ${m - 3}Q111 ${m + 14} 100 ${m + 14}Q89 ${m + 14} 87 ${m - 3}Z`, fill: p.ink });
      out.push({ part: 'mouth', d: `M93 ${m + 8}Q100 ${m + 4} 107 ${m + 8}Q104 ${m + 13} 100 ${m + 13}Q96 ${m + 13} 93 ${m + 8}Z`, fill: '#E86A5C' });
      break;
    case 'worried':
      eye(86); eye(114);
      brows('M78 79Q85 76 93 72', 'M107 72Q115 76 122 79');
      out.push({ part: 'mouth', d: `M91 ${m + 4}Q100 ${m - 3} 109 ${m + 4}`, stroke: p.ink, width: 3.2 });
      break;
    case 'stern':
      eye(86); eye(114);
      out.push({ part: 'eyes', d: 'M77 84Q86 80 94 85L94 82Q86 77 77 81Z', fill: p.skin });
      out.push({ part: 'eyes', d: 'M106 85Q114 80 123 84L123 81Q114 77 106 82Z', fill: p.skin });
      brows('M78 74Q86 77 94 80', 'M106 80Q114 77 122 74');
      out.push({ part: 'mouth', d: `M92 ${m + 2}Q100 ${m} 108 ${m + 2}`, stroke: p.ink, width: 3.2 });
      break;
    case 'sleepy':
      arc(86, false); arc(114, false);
      brows('M78 79Q86 77 93 79', 'M107 79Q114 77 122 79');
      out.push({ part: 'mouth', d: ellipse(100, m + 3, 3.6, 4.4), fill: p.ink });
      break;
  }
  return out;
}

// ---------- Individual coaches ----------
function marcus(mood: Mood): Shape[] {
  const p = COACHES.marcus.palette;
  const wreath: Shape[] = [];
  // Laurel wreath: two branches meeting above the brow.
  for (let i = 0; i < 6; i++) {
    const t = i / 5;
    const lx = 66 + t * 28, ly = 72 - Math.sin(t * Math.PI * 0.9) * 16;
    const rx = 134 - t * 28;
    wreath.push({ part: 'head', d: leaf(lx, ly, -150 + t * 40, 13, 4.2), fill: i % 2 ? '#7FA34A' : '#98BD5A' });
    wreath.push({ part: 'head', d: leaf(rx, ly, -30 - t * 40, 13, 4.2), fill: i % 2 ? '#7FA34A' : '#98BD5A' });
  }
  return [
    ...anatomy(p),
    { part: 'body', d: 'M50 152C78 160 116 180 140 200H116C94 186 70 172 42 162Z', fill: p.robeShade },
    { part: 'body', d: 'M44 158C74 166 112 184 132 200', stroke: p.trim, width: 4 },
    { part: 'body', d: ellipse(58, 160, 6), fill: p.trim },
    // Curly hair cap
    { part: 'head', d: 'M62 88C58 56 78 44 100 44C122 44 142 56 138 88C132 74 124 66 100 64C76 66 68 74 62 88Z', fill: p.hair },
    { part: 'head', d: curls([[66, 76, 9], [72, 62, 10], [84, 52, 10], [100, 49, 10], [116, 52, 10], [128, 62, 10], [134, 76, 9]]), fill: p.hair },
    { part: 'head', d: curls([[70, 66, 4], [90, 52, 4], [110, 52, 4], [130, 66, 4]]), fill: p.hairShade },
    ...wreath,
    // Curly beard framing a mustache gap for the mouth
    { part: 'head', d: 'M63 98C64 132 80 149 100 151C120 149 136 132 137 98C131 111 124 116 116 114C109 120 91 120 84 114C76 116 69 111 63 98Z', fill: p.hair },
    { part: 'head', d: curls([[68, 118, 7], [76, 132, 8], [88, 142, 8], [100, 146, 8], [112, 142, 8], [124, 132, 8], [132, 118, 7]]), fill: p.hair },
    { part: 'head', d: 'M86 113Q93 108 100 111Q107 108 114 113Q107 116 100 114Q93 116 86 113Z', fill: p.hairShade },
    ...blush(p),
    ...face(p, mood, p.hairShade, 119),
  ];
}
function seneca(mood: Mood): Shape[] {
  const p = COACHES.seneca.palette;
  return [
    // Quill tucked behind the ear, drawn behind the head.
    { part: 'prop', d: 'M150 46C162 54 162 76 146 96L141 93C150 76 150 60 150 46Z', fill: '#F7F1E3' },
    { part: 'prop', d: 'M150 48C152 64 148 80 142 94', stroke: '#C9B79A', width: 1.6 },
    ...anatomy(p),
    { part: 'body', d: 'M152 156C124 162 88 182 66 200H92C112 186 136 172 160 164Z', fill: p.robeShade },
    { part: 'body', d: 'M156 160C128 168 94 186 78 200', stroke: p.trim, width: 4 },
    // Scroll held at the chest
    { part: 'body', d: 'M42 176H86V194H42Z', fill: '#F4E3C3' },
    { part: 'body', d: ellipse(42, 185, 6, 9), fill: '#E2CBA0' },
    { part: 'body', d: ellipse(86, 185, 6, 9), fill: '#E2CBA0' },
    { part: 'body', d: 'M52 182H76M52 188H70', stroke: '#B79F78', width: 2 },
    // Bald crown with a silver fringe and a neat short beard
    { part: 'head', d: 'M62 104C56 86 60 70 72 64C68 78 68 92 72 108C67 109 64 107 62 104Z', fill: p.hair },
    { part: 'head', d: 'M138 104C144 86 140 70 128 64C132 78 132 92 128 108C133 109 136 107 138 104Z', fill: p.hair },
    { part: 'head', d: 'M80 62Q100 54 120 62', stroke: p.shade, width: 2.4, alpha: 0.7 },
    { part: 'head', d: 'M84 69Q100 63 116 69', stroke: p.shade, width: 2.2, alpha: 0.55 },
    { part: 'head', d: 'M66 106C70 128 84 141 100 142C116 141 130 128 134 106C128 118 120 124 112 124C106 128 94 128 88 124C80 124 72 118 66 106Z', fill: p.hair },
    { part: 'head', d: 'M87 114Q100 109 113 114Q106 118 100 116Q94 118 87 114Z', fill: p.hairShade },
    ...blush(p),
    ...face(p, mood, p.hairShade, 121),
  ];
}
function epictetus(mood: Mood): Shape[] {
  const p = COACHES.epictetus.palette;
  return [
    // Walking staff behind the shoulder — his crutch, and his whole argument about freedom.
    { part: 'prop', d: 'M150 200L172 30', stroke: '#8A5A33', width: 9 },
    { part: 'prop', d: 'M163 40Q176 30 184 40', stroke: '#8A5A33', width: 8 },
    { part: 'prop', d: 'M158 110L166 46', stroke: '#A8774B', width: 2.4, alpha: 0.8 },
    ...anatomy(p),
    { part: 'body', d: 'M70 146Q100 166 130 146', stroke: p.trim, width: 4 },
    { part: 'body', d: 'M62 158Q66 180 60 200M138 158Q134 180 140 200', stroke: p.robeShade, width: 3 },
    // Shaggy hair
    { part: 'head', d: 'M60 96C52 62 74 42 100 42C126 42 148 62 140 96C136 82 130 72 118 66C112 72 90 72 82 66C70 72 64 82 60 96Z', fill: p.hair },
    { part: 'head', d: leaf(80, 50, 200, 16, 5) + leaf(100, 44, 250, 14, 5) + leaf(120, 50, 330, 16, 5), fill: p.hair },
    { part: 'head', d: 'M118 48Q128 52 132 62', stroke: '#7D7068', width: 2.4 },
    // Long philosopher's beard
    { part: 'head', d: 'M62 100C62 136 76 160 100 176C124 160 138 136 138 100C132 114 124 120 115 118C108 124 92 124 85 118C76 120 68 114 62 100Z', fill: p.hair },
    { part: 'head', d: 'M88 138Q94 156 100 170M112 138Q106 156 100 170M100 140V160', stroke: p.hairShade, width: 2.4 },
    { part: 'head', d: 'M108 126Q114 140 112 150', stroke: '#7D7068', width: 2 },
    { part: 'head', d: 'M85 116Q92 110 100 113Q108 110 115 116Q108 119 100 117Q92 119 85 116Z', fill: p.hairShade },
    ...blush(p),
    ...face(p, mood, p.hairShade, 121),
  ];
}
/** Lashes at the outer corners, following the eye shape each mood uses. */
function lashes(mood: Mood, ink: string): Shape[] {
  const open = mood === 'calm' || mood === 'worried' || mood === 'stern';
  const d = open ? 'M79.5 85.5L75.5 82.3M81.6 82.9L79 79.2M120.5 85.5L124.5 82.3M118.4 82.9L121 79.2'
    : mood === 'cheer' ? 'M79 91.5L74.8 89.6M121 91.5L125.2 89.6'
    : 'M79 90L74.8 91.6M121 90L125.2 91.6';
  return [{ part: 'eyes', d, stroke: ink, width: 2.2 }];
}
function porcia(mood: Mood): Shape[] {
  const p = COACHES.porcia.palette;
  const palla = '#EFE3C8', pallaShade = '#D6C4A0';
  return [
    // Coiled bun on the crown with a gold pin, behind the head.
    { part: 'head', d: ellipse(100, 41, 21, 14.5), fill: p.hair },
    { part: 'head', d: 'M84 41Q100 29 116 41M89 47Q100 38 111 47', stroke: p.hairShade, width: 2.4 },
    { part: 'head', d: 'M82 34L121 45', stroke: p.trim, width: 2.8 },
    { part: 'head', d: ellipse(81, 33.6, 3.3), fill: '#FFF6E5' },
    ...anatomy(p),
    // Stola in teal, an ivory palla over the left shoulder, a gold brooch on the right.
    { part: 'body', d: 'M120 152C140 158 156 172 162 200H140C136 182 128 166 116 156Z', fill: p.robeShade },
    { part: 'body', d: 'M30 200C30 178 40 162 58 152C80 146 104 150 118 156C108 170 86 186 70 200Z', fill: palla },
    { part: 'body', d: 'M48 166C66 158 90 158 106 162M44 182C60 174 78 172 92 174', stroke: pallaShade, width: 2.6 },
    { part: 'body', d: ellipse(138, 160, 6.5), fill: p.trim },
    { part: 'body', d: ellipse(138, 160, 2.6), fill: '#B98B2E' },
    // A fine gold necklace with a single drop.
    { part: 'body', d: 'M87 146Q100 157 113 146', stroke: p.trim, width: 2.2 },
    { part: 'body', d: ellipse(100, 155.5, 2.8), fill: p.trim },
    // Centre-parted waves that sweep over the ears into the bun.
    { part: 'head', d: 'M61 100C54 64 76 47 100 47C124 47 146 64 139 100C135 88 130 78 118 71C111 67 105 65 100 66C95 65 89 67 82 71C70 78 65 88 61 100Z', fill: p.hair },
    { part: 'head', d: 'M63 80C54 88 52 105 59 116C63 121 70 120 72 115C70 106 71 96 75 87C71 83 67 80 63 80Z', fill: p.hair },
    { part: 'head', d: 'M137 80C146 88 148 105 141 116C137 121 130 120 128 115C130 106 129 96 125 87C129 83 133 80 137 80Z', fill: p.hair },
    { part: 'head', d: 'M60 98Q64 106 63 114M140 98Q136 106 137 114', stroke: p.hairShade, width: 2.2 },
    { part: 'head', d: 'M100 48V66', stroke: p.hairShade, width: 2 },
    { part: 'head', d: 'M70 76Q80 70 90 73M65 88Q74 80 85 80M130 76Q120 70 110 73M135 88Q126 80 115 80', stroke: p.hairShade, width: 2.3 },
    // Gold drop earrings below the waves.
    { part: 'head', d: 'M66 119V125M134 119V125', stroke: p.trim, width: 1.8 },
    { part: 'head', d: ellipse(66, 128, 3) + ellipse(134, 128, 3), fill: p.trim },
    ...blush(p),
    ...face(p, mood, p.hairShade, 117),
    ...lashes(mood, p.ink),
  ];
}
export function coachShapes(id: CoachId, mood: Mood): Shape[] {
  return stacked(id === 'marcus' ? marcus(mood) : id === 'seneca' ? seneca(mood) : id === 'porcia' ? porcia(mood) : epictetus(mood), COACH_LAYERS);
}

// ---------- Streak lamp: a Roman oil lamp (lucerna) ----------
export type LampState = 'lit' | 'ember' | 'out';
export type LampPart = 'body' | 'flame' | 'glow' | 'smoke';
export interface LampShape { d: string; fill?: string; stroke?: string; width?: number; alpha?: number; part: LampPart }
export function lampShapes(state: LampState): LampShape[] {
  const clay = state === 'out' ? '#8C7A6B' : '#C8743F', clayShade = state === 'out' ? '#6E6055' : '#A2582C';
  const shapes: LampShape[] = [];
  if (state === 'lit') shapes.push({ part: 'glow', d: ellipse(96, 30, 26), fill: '#FFB347', alpha: 0.22 });
  shapes.push(
    { part: 'body', d: 'M10 74C10 62 28 56 50 56H72L92 50C98 48 102 54 98 60L86 74C80 84 66 90 50 90C28 90 10 86 10 74Z', fill: clay },
    { part: 'body', d: 'M12 78C20 86 34 90 50 90C66 90 80 84 86 74L90 70C84 82 68 94 50 94C30 94 16 88 12 78Z', fill: clayShade },
    { part: 'body', d: ellipse(42, 66, 14, 5), fill: clayShade },
    { part: 'body', d: 'M10 70C2 66 2 56 10 54', stroke: clay, width: 6 },
    { part: 'body', d: 'M30 92L28 100H70L66 92Z', fill: clayShade },
  );
  if (state === 'lit') shapes.push(
    { part: 'flame', d: 'M92 50C80 38 86 22 96 6C100 20 112 30 104 46C102 50 96 52 92 50Z', fill: '#FF9F1C' },
    { part: 'flame', d: 'M94 48C88 40 92 30 97 22C99 32 106 38 101 46C99 49 96 49 94 48Z', fill: '#FFE066' },
  );
  if (state === 'ember') shapes.push(
    { part: 'flame', d: 'M93 50C88 44 92 36 96 30C98 38 102 42 99 48C98 50 95 51 93 50Z', fill: '#E76F51' },
    { part: 'flame', d: 'M94 49C92 46 94 42 96 39C97 43 99 45 97 48Z', fill: '#FFB347' },
  );
  if (state === 'out') shapes.push({ part: 'smoke', d: 'M95 48C90 38 100 32 95 22C92 16 98 10 96 4', stroke: '#9AA0A6', width: 3, alpha: 0.6 });
  return stacked(shapes, LAMP_LAYERS);
}
export const LAMP_VIEWBOX = '0 0 120 104';
