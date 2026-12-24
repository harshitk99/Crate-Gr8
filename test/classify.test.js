import assert from 'node:assert/strict';
import test from 'node:test';
import { ARTISTS, GENRES } from '../server/catalog.js';
import { classify, cleanTitle, findBpm, findDate, findKey, unknownArtist } from '../server/classify.js';

const labels = ['The Weeknd', 'Travis Scott', 'Drake'].map((name, i) => ({ id: String(i), kind: 'artist', name, active: 1 }));
const ctx = { labels, artistProfiles: new Map(ARTISTS.filter((a) => labels.some((l) => l.name === a.name)).map((a) => [a.name, a.profile])), genreProfiles: new Map(GENRES.map((g) => [g.name, g.profile])) };
const go = (rel_path, extra = {}) => classify({ rel_path, tags: {}, ...extra }, ctx);

test('artist from names and folders', () => {
  for (const [path, want] of [
    ['x/[FREE] Weeknd Type Beat - Midnight 110bpm.mp3', 'The Weeknd'],
    ['the_weeknd_type_beat_final.wav', 'The Weeknd'],
    ['a/After Hours (The Weekend type beat).mp3', 'The Weeknd'],
    ['travis type beat - goosebump.mp3', 'Travis Scott'],
    ['Beats/Travis Scott/untitled 4.wav', 'Travis Scott'],
    ['Beats/DRAKE BEATS/2024/loop.wav', 'Drake'],
    ['Drake x Gunna type beat.mp3', 'Drake'],
    ['Gunna x Drake type beat.mp3', 'Drake'],           // both named: the lane you asked for wins
    ['Weeknd/Pop Smoke type beat.mp3', 'Pop Smoke'],    // file name beats folder
    ['Osamason type beat 150.mp3', 'Osamason'],
    ['Future type beat - glow.mp3', 'Future'],
  ]) assert.equal(go(path).artist?.name, want, path);
});
test('ordinary words are not mistaken for labels', () => {
  assert.equal(go('Beats/Back To The Future.mp3').artist, null);
  assert.equal(go('Beats/Divine Timing.mp3').artist, null);
  assert.equal(go('Beats/Empty House.mp3').genre, null);
  assert.equal(go('Beats/By The Weekend.mp3').artist, null);
  assert.equal(unknownArtist('dark trap type beat.mp3'), null);
});
test('genre from names', () => {
  assert.equal(go('uk drill beat 142.mp3').genre.name, 'Drill');
  assert.equal(go('Trap/x.mp3').genre.name, 'Trap');
  assert.equal(go('sad rnb loop.mp3').genre.name, 'R&B');
  assert.notEqual(go('Pop Smoke type beat.mp3').genre?.name, 'Pop');
});
test('dates', () => {
  for (const [p, want, src] of [
    ['Midnight 2024-03-12.mp3', '2024-03-12', 'name'], ['a/March 2024/x.mp3', '2024-03-01', 'folder'], ['2023/11 - November/x.wav', '2023-11-01', 'folder'],
    ['2023/07/x.wav', '2023-07-01', 'folder'], ['beat 25.12.2024.mp3', '2024-12-25', 'name'], ['20240612_idea.wav', '2024-06-12', 'name'], ['Jan 5 2025 loop.mp3', '2025-01-05', 'name'],
    ['beat 03-04-2024.mp3', '2022-01-01', 'file'], ['dark 140 2am.mp3', '2022-01-01', 'file'],
  ]) assert.deepEqual(findDate(p, {}, Date.UTC(2022, 0, 1)), { date: want, source: src }, p);
});
test('bpm and key in names', () => {
  assert.equal(findBpm('x 140bpm.mp3'), 140); assert.equal(findBpm('x BPM 92.mp3'), 92); assert.equal(findBpm('808 night.mp3'), null);
  assert.equal(findKey('x Cm.mp3'), 'C minor'); assert.equal(findKey('x_F#min_140.wav'), 'F# minor'); assert.equal(findKey('x Bb major.wav'), 'A# major');
  assert.equal(findKey('A minor thing.mp3'), 'A minor'); assert.equal(findKey('i am here.mp3'), null); assert.equal(findKey('Dam.mp3'), null);
});
test('titles', () => {
  const W = ['The Weeknd', 'weeknd'];
  assert.equal(cleanTitle('[FREE] Weeknd Type Beat - Midnight 110bpm Cm.mp3', W), 'Midnight');
  assert.equal(cleanTitle('MIDNIGHT (Weeknd Type Beat) 140bpm.mp3', W), 'Midnight');
  assert.equal(cleanTitle('weeknd type beat "Neon Rain".mp3', W), 'Neon Rain');
  assert.equal(cleanTitle('Travis Scott - Mirage 2024-03-02.wav', ['Travis Scott']), 'Mirage');
  assert.equal(cleanTitle('[FREE] Weeknd Type Beat - Phantom 121bpm F#.wav', W), 'Phantom');
  assert.equal(cleanTitle('02_ghost town_v3.wav'), '02 Ghost Town V3');
  assert.equal(cleanTitle('Free Fall.mp3'), 'Free Fall');
  assert.ok(cleanTitle('weeknd type beat.mp3', W).length > 2);
});
