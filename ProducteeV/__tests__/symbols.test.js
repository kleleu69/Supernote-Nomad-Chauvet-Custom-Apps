import {pageSymbols, taskSquareGeometry} from '../src/symbols';
import {replaceGeometries} from '../src/geometry';

const size = {width: 1404, height: 1872};
function ink(num, points) {
  const xs = points.map(p => p.x);
  const ys = points.map(p => p.y);
  return {
    type: 0, numInPage: num, layerNum: 0, maxX: size.height, maxY: size.width,
    recognizeResult: {
      up_left_point_x: Math.min(...xs), down_right_point_x: Math.max(...xs),
      up_left_point_y: Math.min(...ys), down_right_point_y: Math.max(...ys),
    },
    stroke: {points: {
      size: async () => points.length,
      getRange: async () => points.map(p => ({x: p.y, y: size.width - p.x})),
    }},
  };
}
const path = vertices => vertices.map(([x, y]) => ({x, y}));
function label(x2, cy) {
  return {type: 500, layerNum: 0, textBox: {
    textContentFull: 'Task', textRect: {left: 100, right: x2, top: cy - 25, bottom: cy + 25},
  }};
}
function hash() {
  return [
    ink(1, path([[530, 400], [515, 480]])),
    ink(2, path([[560, 400], [545, 480]])),
    ink(3, path([[500, 425], [580, 425]])),
    ink(4, path([[500, 455], [580, 455]])),
  ];
}
function apply(symbols) {
  for (const change of [...symbols.hashes, ...symbols.squares].flatMap(symbol => symbol.changes)) {
    change.element.type = 700;
    change.element.geometry = change.geometry;
  }
}

test('four crossing strokes become a clean hash and remain detectable without further edits', async () => {
  const elements = hash();
  const first = await pageSymbols(elements, size);
  expect(first.hashes).toHaveLength(1);
  expect(first.hashes[0].changes).toHaveLength(4);
  expect(first.hashes[0].changes.every(change => change.geometry.type === 'straightLine')).toBe(true);
  apply(first);
  const second = await pageSymbols(elements, size);
  expect(second.hashes).toHaveLength(1);
  expect(second.hashes[0].changes).toEqual([]);
});

test('detects a small handwritten hash whose lines cross near their ends', async () => {
  const elements = [
    ink(1, path([[504, 400], [504, 420]])),
    ink(2, path([[516, 400], [516, 420]])),
    ink(3, path([[503, 404], [523, 404]])),
    ink(4, path([[503, 416], [523, 416]])),
  ];
  expect((await pageSymbols(elements, size)).hashes).toHaveLength(1);
});

test.each([-1, 4])('unreadable stroke points (%s) preserve the ink and do not prevent other symbol detections', async count => {
  const broken = ink(175, path([[700, 700], [740, 700], [740, 740], [700, 740], [700, 700]]));
  broken.stroke.points.size = async () => count;
  broken.stroke.points.getRange = jest.fn(async () => []);
  const warning = jest.fn();
  const symbols = await pageSymbols([...hash(), label(650, 720), broken], size, new Set(), warning);
  expect(symbols.hashes).toHaveLength(1);
  expect(symbols.squares).toEqual([]);
  expect(warning).toHaveBeenCalledWith(expect.stringContaining('stroke 175'));
  expect(broken.type).toBe(0);
  expect(broken.geometry).toBeUndefined();
  if (count < 0) expect(broken.stroke.points.getRange).not.toHaveBeenCalled();
});

test('does not turn a four-stroke rectangle, linked writing or a title into a hash', async () => {
  const edges = [
    ink(1, path([[500, 400], [500, 480]])), ink(2, path([[580, 400], [580, 480]])),
    ink(3, path([[500, 400], [580, 400]])), ink(4, path([[500, 480], [580, 480]])),
  ];
  expect((await pageSymbols(edges, size)).hashes).toEqual([]);
  const linked = hash();
  linked[0].link = {id: 'preserve'};
  expect((await pageSymbols(linked, size)).hashes).toEqual([]);
  expect((await pageSymbols(hash(), size, new Set([1]))).hashes).toEqual([]);
});

test('native one-pixel endpoint quantization does not repeatedly rewrite a rendered hash', async () => {
  const elements = hash();
  apply(await pageSymbols(elements, size));
  elements[1].geometry.points = elements[1].geometry.points.map(point => ({...point, x: point.x + 1}));
  const symbols = await pageSymbols(elements, size);
  expect(symbols.hashes).toHaveLength(1);
  expect(symbols.hashes[0].changes).toEqual([]);
});

test('rough empty and oversized-tick boxes become equal squares without losing their checked state', async () => {
  const elements = [
    label(400, 520), label(400, 720),
    ink(10, path([[500, 500], [526, 500], [536, 534], [501, 534], [500, 500]])),
    ink(11, path([[500, 700], [550, 700], [550, 736], [500, 736], [500, 700]])),
    ink(12, path([[505, 700], [522, 725], [580, 660]])),
  ];
  const symbols = await pageSymbols(elements, size);
  expect(symbols.squares).toHaveLength(2);
  expect(symbols.squares.map(square => square.checked)).toEqual([false, true]);
  expect(symbols.squares.map(square => [square.box.x2 - square.box.x1, square.box.y2 - square.box.y1]))
    .toEqual([[48, 48], [48, 48]]);
  expect(symbols.squares[1].changes.map(change => change.element.numInPage)).toEqual([11, 12]);
  apply(symbols);
  const again = await pageSymbols(elements, size);
  expect(again.squares.map(square => square.checked)).toEqual([false, true]);
  expect(again.squares.flatMap(square => square.changes)).toEqual([]);
});

test('one-pixel native quantization does not repeatedly rewrite a rendered task square', async () => {
  const elements = [
    label(400, 520),
    ink(10, path([[500, 500], [526, 500], [536, 534], [501, 534], [500, 500]])),
  ];
  apply(await pageSymbols(elements, size));
  elements[1].geometry.points[1].x -= 1;
  elements[1].geometry.points[1].y += 1;
  const result = await pageSymbols(elements, size);
  expect(result.squares).toHaveLength(1);
  expect(result.squares[0].changes).toEqual([]);
});

test('one-pixel native quantization does not repeatedly rewrite a rendered checkmark', async () => {
  const elements = [
    label(400, 720),
    ink(11, path([[500, 700], [550, 700], [550, 736], [500, 736], [500, 700]])),
    ink(12, path([[505, 700], [522, 725], [580, 660]])),
  ];
  apply(await pageSymbols(elements, size));
  elements[2].geometry.points[1].x -= 1;
  elements[2].geometry.points[1].y += 1;
  const result = await pageSymbols(elements, size);
  expect(result.squares).toHaveLength(1);
  expect(result.squares[0].checked).toBe(true);
  expect(result.squares[0].changes).toEqual([]);
});

test('square-looking letters inside words and unlabeled outlines remain untouched', async () => {
  const letter = ink(10, path([[500, 500], [526, 500], [536, 534], [501, 534], [500, 500]]));
  letter.stroke.points.size = jest.fn(letter.stroke.points.size);
  expect((await pageSymbols([letter], size)).squares).toEqual([]);
  expect((await pageSymbols([label(490, 520), letter], size)).squares).toEqual([]);
  expect((await pageSymbols([label(400, 520), letter,
    ink(11, path([[550, 500], [560, 530]]))], size)).squares).toEqual([]);
  expect(letter.stroke.points.size).not.toHaveBeenCalled();
});

test('accepts a separated task box with a small but visible gap after the label', async () => {
  const box = ink(10, path([[500, 500], [540, 500], [540, 535], [500, 535], [500, 500]]));
  expect((await pageSymbols([label(478, 520), box], size)).squares).toHaveLength(1);
  expect((await pageSymbols([label(481, 520), box], size)).squares).toEqual([]);
});

test('ticked geometry retraces only the two checkmark arms, never a triangle', () => {
  const {tick} = taskSquareGeometry({x1: 500, y1: 700, x2: 540, y2: 740}, size);
  expect(tick.points).toHaveLength(5);
  expect(tick.points[3]).toEqual(tick.points[1]);
  expect(tick.points[4]).toEqual(tick.points[0]);
});

test('partial native modification is an error and recycles every created geometry', async () => {
  const symbols = await pageSymbols(hash(), size);
  let uuid = 0;
  const api = {
    createElement: jest.fn(async () => ({success: true, result: {type: 700, uuid: String(++uuid)}})),
    modifyPageElements: jest.fn(async () => ({success: true, result: [1, 2, 3]})),
    recycleElement: jest.fn(),
  };
  await expect(replaceGeometries(symbols.hashes[0].changes, 9, api, async () => {}))
    .rejects.toThrow('did not confirm');
  expect(api.modifyPageElements.mock.calls[0][0].map(element => element.numInPage)).toEqual([1, 2, 3, 4]);
  expect(api.recycleElement).toHaveBeenCalledTimes(4);
});
