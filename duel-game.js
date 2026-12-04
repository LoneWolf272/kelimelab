'use strict';

const KL157Game = (() => {
  const countdownSeconds = 5;
  const limit = 60;

  function deck(cards, level, seed) {
    let state = 2166136261;
    for (const char of seed) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
    function random(max) {
      state = (state + 0x6D2B79F5) | 0;
      let value = Math.imul(state ^ (state >>> 15), state | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return Math.floor(((value ^ (value >>> 14)) >>> 0) / 4294967296 * max);
    }
    function shuffle(items) {
      for (let i = items.length - 1; i > 0; i--) {
        const j = random(i + 1);
        [items[i], items[j]] = [items[j], items[i]];
      }
      return items;
    }
    const unique = new Map();
    for (const card of cards) {
      if (level.startsWith('topic:') ? card.category !== level.slice(6) : level !== 'mixed' && card.level !== level) continue;
      const word = card.en?.trim();
      const answer = card.tr?.trim();
      if (word && answer && !unique.has(word.toLowerCase())) {
        unique.set(word.toLowerCase(), { word, answer });
      }
    }
    const pool = [...unique.values()];
    const answers = [...new Set(pool.map(card => card.answer))];
    if (pool.length < 4 || answers.length < 4) throw Error('Bu seviye için yeterli yarış sorusu yok.');
    return shuffle(pool).slice(0, limit).map(({ word, answer }) => {
      const decoys = shuffle(answers.filter(text => text !== answer)).slice(0, 3);
      const options = shuffle([answer, ...decoys]);
      return { word, options, correct: options.indexOf(answer) };
    });
  }

  function startTime(room) {
    return room.startedAt.toMillis() + (room.countdown ?? 3) * 1000;
  }

  function phase(room, now) {
    if (room.finishedAt) return 'result';
    if (!room.startedAt) return 'lobby';
    const start = startTime(room);
    if (now < start) return 'countdown';
    if (now >= start + room.duration * 1000 ||
        (room.hostState.count === (room.deckSize ?? limit) && room.guestState.count === (room.deckSize ?? limit))) return 'finalizing';
    return 'race';
  }

  return { countdownSeconds, limit, deck, startTime, phase };
})();
