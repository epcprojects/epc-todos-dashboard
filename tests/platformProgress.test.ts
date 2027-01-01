import { describe, expect, it } from 'vitest';
import { platformProgress, statusForFileProgress } from '@/lib/platform-progress';

const all = 'LinkedIn, Facebook, Instagram, YouTube, TikTok';

describe('file attachment platform progress', () => {
  it('counts distinct required platform folders', () => {
    expect(platformProgress(all, [
      'Automation-Folder/Facebook/1_Dec.png',
      'Automation-Folder/Facebook/1_Dec-extra.png',
      'Automation-Folder/Linkedin/1_Dec.png',
    ])).toMatchObject({ done: 2, total: 5 });
  });
  it('reaches all platforms only after the last folder is attached', () => {
    const keys = ['Linkedin', 'Facebook', 'Instagram', 'Youtube', 'Tiktok'].map((folder) => `Automation-Folder/${folder}/1_Dec.png`);
    expect(platformProgress(all, keys.slice(0, 4)).done).toBe(4);
    expect(platformProgress(all, keys)).toMatchObject({ done: 5, total: 5 });
  });
  it('uses a task\'s current platform list after YouTube is removed', () => {
    const keys = ['Linkedin', 'Facebook', 'Instagram', 'Tiktok'].map((folder) => `Automation-Folder/${folder}/28_Nov.png`);
    const progress = platformProgress('LinkedIn, Facebook, Instagram, TikTok', keys);
    expect(progress).toMatchObject({ done: 4, total: 4 });
    expect(statusForFileProgress('in_progress', progress)).toBe('completed');
  });
  it('clears Completed after deletion and allows a fresh upload', () => {
    const one = platformProgress(all, ['Automation-Folder/Facebook/29_Nov.png']);
    const none = platformProgress(all, []);
    expect(statusForFileProgress('completed', one)).toBe('in_progress');
    expect(statusForFileProgress('completed', none)).toBe('not_started');
    expect(statusForFileProgress('not_started', one)).toBe('in_progress');
    expect(statusForFileProgress('in_progress', none)).toBe('not_started');
  });
});
