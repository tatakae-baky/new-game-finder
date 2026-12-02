(() => {
  const now = Date.now();
  const P = new URLSearchParams(location.search);
  const slug = s => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const defs = [
    { t: '007 First Light', d: '2026-05-27', sc: 100, cover: 5, guide: true },
    { t: 'CONTROL Resonant', d: '2026-09-24', sc: 100, cover: 4 },
    { t: 'LEGO Batman: Legacy of the Dark Knight', d: '2026-05-22', sc: 98, cover: 4, guide: true },
    { t: 'Pokémon Pokopia', d: '2026-03-05', sc: 98, cover: 3 },
    { t: 'The Legend of Zelda: Ocarina of Time', d: '2026-11-05', sc: 98, cover: 4, guide: true },
    { t: 'Final Fantasy VII Remake INTERGRADE', d: '2026-01-22', sc: 96, cover: 2 },
    { t: "Fire Emblem: Fortune's Weave", d: '2026-09-17', sc: 95, cover: 3 },
    { t: 'Halo: Campaign Evolved', d: '2026-07-28', sc: 95, cover: 2 },
    { t: 'Onimusha: Way of the Sword', d: '2026-09-04', sc: 95, cover: 1 },
    { t: 'Resident Evil Requiem', d: '2026-02-27', sc: 95, cover: 4, guide: true },
    { t: 'SAROS', d: '2026-04-30', sc: 95, cover: 3 },
    { t: 'Phantom Blade Zero', d: '2026-10-28', sc: 94, cover: 2 },
    { t: 'STAR WARS Zero Company', d: '2026-08-15', sc: 92, cover: 1 },
    { t: 'The Witcher 4: A New Saga Begins With a Very Long Subtitle', d: '2026-06-10', sc: 91, cover: 2 },
    { t: 'Untitled Project', d: '2026-12-15', sc: null, cover: 0 },
    { t: 'Shadows of the Damned: Hella Remastered', d: '2026-10-01', sc: 88, cover: 1, adult: true },
    { t: 'Mystery Game', d: '2026-01-01', sc: null, cover: 0, yearOnly: true },
    { t: 'Elden Ring: Nightreign', d: '2026-05-30', sc: 90, cover: 1, pending: true },
    { t: 'Hollow Knight: Silksong', d: '2026-09-18', sc: 97, cover: 0 },
    { t: "Baldur's Gate 3", d: '2026-08-03', sc: 96, cover: 2, guide: true },
    { t: 'Avowed', d: '2026-02-18', sc: 89, cover: 1 },
    { t: 'Fable', d: '2026-11-12', sc: 87, cover: 0 },
    { t: 'Perfect Dark', d: '2026-06-23', sc: 85, cover: 1 },
    { t: 'South of Midnight', d: '2026-04-08', sc: 86, cover: 2 },
    { t: 'Clair Obscur: Expedition 33', d: '2026-04-24', sc: 94, cover: 3 },
    { t: 'Death Stranding 2: On the Beach', d: '2026-06-26', sc: 93, cover: 2 },
    { t: 'Grand Theft Auto VI', d: '2026-11-19', sc: 99, cover: 0 },
    { t: 'Metroid Prime 4: Beyond', d: '2026-12-03', sc: 92, cover: 0 },
    { t: 'Ninja Gaiden 4', d: '2026-10-21', sc: 90, cover: 2 },
    { t: 'Mafia: The Old Country', d: '2026-08-08', sc: 88, cover: 1 }
  ];
  let pid = 1;
  // cd = the day the game was added in the NoobFeed backend, newest first.
  const listed = i => new Date(now - (i * 3 + 1) * 864e5).toISOString().slice(0, 10);
  const games = defs.map((g, i) => ({
    id: i + 1, t: g.t, s: slug(g.t), d: g.d, y: !!g.yearOnly, a: !!g.adult, sc: g.sc, cd: listed(i)
  }));
  const posts = [];
  const cats = ['news', 'reviews', 'features', 'guides'];
  const users = ['noobfeed', 'staff', 'jane', 'alex'];
  const add = (gameId, cat, day, title, ok = true) => {
    posts.push({
      id: pid++, g: gameId, t: title, s: slug(title), d: day,
      c: cat, u: users[pid % users.length], ok
    });
  };
  games.forEach((g, i) => {
    const def = defs[i];
    for (let k = 0; k < (def.cover || 0); k++) {
      const cat = def.guide && k === 0 ? 'guides' : cats[k % cats.length];
      const date = new Date(Date.UTC(2026, 10, 20 - (i * 4 + k * 6))).toISOString().slice(0, 10);
      const title = cat === 'guides'
        ? `${g.t} guide: tips and tricks`
        : cat === 'reviews'
          ? `${g.t} review`
          : cat === 'features'
            ? `${g.t}: everything we know`
            : `${g.t} gets a new update`;
      add(g.id, cat, date, title, !(def.pending && k === 0));
    }
  });
  // An old post so the history line has a realistic start date.
  add(games[26].id, 'news', '2024-12-08', 'Grand Theft Auto VI: the first trailer, analysed');
  // Hardware posts are ignored by default.
  add(games[10].id, 'hardware', '2026-10-05', 'The best hardware for SAROS');
  add(games[10].id, 'hardware', '2026-09-22', 'SAROS on PS5 Pro: performance check');
  // A title-matched post for a game covered under a different id.
  add(games[7].id, 'features', '2026-11-01', 'Phantom Blade Zero: combat deep dive');
  // A long post title to test wrapping.
  add(games[13].id, 'features', '2026-10-12', "The Witcher 4: everything we know about CD Projekt Red's next saga, from release date to gameplay");
  window.chrome = {
    storage: {
      local: {
        get: async () => {
          if (location.search.includes('slow')) await new Promise(r => setTimeout(r, 5000));
          return {
          S: {
            year: P.get('year') || 'cur', when: P.get('when') || 'released',
            sort: P.get('sort') || 'score', cov: P.get('cov') || 'all',
            score: P.get('score') || 'any', adult: false, q: location.search.includes('empty') ? 'zzzz' : '',
            depth: '2025-01-01', ignore: 'hardware'
          },
          games, posts,
          meta: { gt: now - 43 * 60 * 1000, pt: now - 60 * 1000, pk: '' }
          };
        },
        set: async () => {},
        remove: async () => {}
      }
    }
  };
  if (location.search.includes('open')) {
    window.addEventListener('load', () => {
      setTimeout(() => {
        const row = document.querySelector('.game-row');
        if (row) row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
      }, 700);
    });
  }
  const openTitle = new URLSearchParams(location.search).get('openTitle');
  if (openTitle) {
    window.addEventListener('load', () => {
      setTimeout(() => {
        const find = () => [...document.querySelectorAll('.game-row')].find(r => r.querySelector('.game-title')?.textContent.includes(openTitle));
        const row = find();
        if (!row) return;
        row.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
        setTimeout(() => find()?.scrollIntoView({ block: 'center' }), 180);
      }, 700);
    });
  }
  if (location.search.includes('settings')) {
    window.addEventListener('load', () => {
      setTimeout(() => {
        const s = document.getElementById('settings');
        if (s) s.open = true;
      }, 700);
    });
  }
})();
