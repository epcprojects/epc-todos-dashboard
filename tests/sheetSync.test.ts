import { describe, expect, it } from 'vitest';
import { colLetter, insertPosition, moveSteps, normName, planSheetRemovals, planSheetWrite, sortedOrder, splitCaption } from '@/lib/sheetSync';

const H = ['Post Text', 'Media File Link', 'Tags', 'Post Type', 'Status', 'Post URL'];
const input = { fileName: '13_Nov.png', kind: 'image' as const, caption: 'Hello world.\n\n#A #B #EndPointClients', title: 'T', postDate: '2026-11-13' };

describe('sheet sync: caption and tags', () => {
  it('moves trailing hashtags to Tags', () => {
    expect(splitCaption('Hello world.\n\n#A #B #C')).toEqual({ text: 'Hello world.', tags: '#A #B #C' });
    expect(splitCaption('One line text #A #B #C')).toEqual({ text: 'One line text', tags: '#A #B #C' });
  });
  it('keeps hashtags inside a sentence and handles no tags', () => {
    expect(splitCaption('I love #design a lot.')).toEqual({ text: 'I love #design a lot.', tags: '' });
    expect(splitCaption('')).toEqual({ text: '', tags: '' });
  });
});

describe('sheet sync: what gets written', () => {
  it('fills only the empty cells of an existing row and never touches the file name', () => {
    const rows = [['', '13_Nov.png', '', 'Image', 'Ready', '']];
    const p = planSheetWrite(H, rows, input);
    expect(p).toEqual({ action: 'update', row: 2, cells: [{ col: 0, value: 'Hello world.' }, { col: 2, value: '#A #B #EndPointClients' }] });
  });
  it('does not overwrite text that is already there', () => {
    const rows = [['Old text', '13_Nov.png', '#X', 'Image', 'Ready', '']];
    expect(planSheetWrite(H, rows, input)).toEqual({ action: 'skip', reason: 'the sheet row is already filled' });
  });
  it('leaves an Uploaded post alone', () => {
    const rows = [['', '13_Nov.png', '', 'Image', 'Uploaded', 'https://x']];
    expect(planSheetWrite(H, rows, input).action).toBe('skip');
  });
  it('matches file names exactly: "13 Nov.png" is not "13_Nov.png"', () => {
    expect(normName('12 Oct.mp4')).not.toBe(normName('12_Oct.mp4'));
    const rows = [['', '13 Nov.png', '', 'Image', 'Ready', '']];
    // a different spelling is a different file: it is added as its own row and the existing row is left untouched
    expect(planSheetWrite(H, rows, input).action).toBe('append');
    expect(planSheetWrite(H, [['', '13_Nov.png', '', 'Image', 'Ready', '']], input).action).toBe('update');
    // a file that is not in the sheet at all is added with its exact name
    expect(planSheetWrite(H, [['', '14_Nov.png', '', 'Image', 'Ready', '']], input).action).toBe('append');
  });
  it('appends a new row with the exact file name, Ready and no URL', () => {
    const p = planSheetWrite(H, [['x', '12_Nov.png', '', 'Image', 'Ready', '']], input);
    expect(p).toEqual({ action: 'append', values: ['Hello world.', '13_Nov.png', '#A #B #EndPointClients', 'Image', 'Ready', ''] });
  });
  it('YouTube layout: date, title, description, tags', () => {
    const YH = ['Publish Date', 'Title', 'Description', 'Tags', 'Video URL / Drive File', 'Status', 'Video URL'];
    const p = planSheetWrite(YH, [], { ...input, fileName: '13_Nov.mp4', kind: 'video' });
    expect(p).toEqual({ action: 'append', values: ['2026-11-13', 'T', 'Hello world.', '#A #B #EndPointClients', '13_Nov.mp4', 'Ready', ''] });
  });
  it('YouTube sheet takes videos only', () => {
    const YH = ['Publish Date', 'Title', 'Description', 'Tags', 'Video URL / Drive File', 'Status', 'Video URL'];
    expect(planSheetWrite(YH, [], input).action).toBe('skip');
  });
  it('skips carousel images and formula-looking text is stored as text', () => {
    expect(planSheetWrite(H, [], { ...input, fileName: '17.1_Oct.png' }).action).toBe('skip');
    const p = planSheetWrite(H, [], { ...input, caption: '=HYPERLINK("x")' });
    expect(p.action === 'append' && p.values[0]).toBe("'=HYPERLINK(\"x\")");
  });
  it('column letters', () => {
    expect([colLetter(0), colLetter(25), colLetter(26)]).toEqual(['A', 'Z', 'AA']);
  });
});

describe('sheet sync: date order', () => {
  const cells = ['12_Nov.png', '12_Nov.mp4', '13_Oct.png', '14_Oct.mp4', '12_Oct.png', '12 Oct.mp4', '17.1_Oct.png,17.2_Oct.png', '17_Oct.mp4', 'notes'];
  it('sorts by month, day, pictures before videos, carousels by number; unnamed rows last', () => {
    expect(sortedOrder(cells).map((i) => cells[i])).toEqual(['12_Oct.png', '12 Oct.mp4', '13_Oct.png', '14_Oct.mp4', '17.1_Oct.png,17.2_Oct.png', '17_Oct.mp4', '12_Nov.png', '12_Nov.mp4', 'notes']);
  });
  it('finds where a new file goes', () => {
    const sorted = ['12_Oct.png', '12_Oct.mp4', '14_Oct.png', '14_Oct.mp4'];
    expect(insertPosition(sorted, '13_Oct.png')).toBe(2);
    expect(insertPosition(sorted, '12_Oct.mp4')).toBe(2);
    expect(insertPosition(sorted, '15_Oct.png')).toBe(4);
    expect(insertPosition(sorted, '11_Oct.png')).toBe(0);
    expect(insertPosition(sorted, 'whatever.png')).toBe(4);
  });
  it('treats January after December as the next year', () => {
    expect(sortedOrder(['02_Jan.png', '30_Dec.png', '12_Oct.png']).map((i) => ['02_Jan.png', '30_Dec.png', '12_Oct.png'][i])).toEqual(['12_Oct.png', '30_Dec.png', '02_Jan.png']);
  });
  it('move steps turn the current order into the target one', () => {
    const target = sortedOrder(cells);
    const cur = cells.map((_, i) => i);
    for (const [from, to] of moveSteps(target)) cur.splice(to, 0, cur.splice(from, 1)[0]);
    expect(cur).toEqual(target);
  });
});

describe('sheet sync: removals', () => {
  it('deletes an exact filename row and preserves another file in a shared cell', () => {
    const rows = [['First', '28_Nov.png'], ['Carousel', '29.1_Nov.png,29.2_Nov.png'], ['Other', '28 Nov.png']];
    expect(planSheetRemovals(H, rows, ['28_Nov.png', '29.1_Nov.png'])).toEqual({
      changes: [{ action: 'delete', rowIndex: 1 }, { action: 'update', rowIndex: 2, media: '29.2_Nov.png' }],
      ambiguous: [],
    });
  });
  it('does not choose between duplicate filename rows', () => {
    expect(planSheetRemovals(H, [['', '28_Nov.png'], ['', '28_Nov.png']], ['28_Nov.png'])).toEqual({ changes: [], ambiguous: ['28_Nov.png'] });
  });
});
