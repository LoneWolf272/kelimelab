(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const screen = $('duelScreen');
  const screenOpen = () => !screen.classList.contains('hidden');
  const game = KL157Game;
  const empty = () => ({ ready: false, rematch: false, count: 0, score: 0, seenAt: null });
  const codePattern = /^[0-9]{6}$/;
  const collection = 'duelsV157';
  const pulseInterval = 7000;
  const feedbackDuration = 220;
  const presenceWindow = 25000;
  const roomWindow = 15 * 60 * 1000;
  let session, opening = false, generation = 0;
  let sdk;

  function reset() {
    generation++;
    session?.unsubscribe?.();
    session?.winListeners?.forEach(stop => stop());
    session = null;
    $('duelSetup').hidden = false;
    $('duelLobby').hidden = true;
    $('duelError').textContent = '';
    $('duelStatus').textContent = '';
    $('duelOptions').replaceChildren();
    $('duelFeedback').textContent = '';
    $('duelHistory').textContent = '';
    $('duelCreate').disabled = $('duelJoin').disabled = false;
    opening = false;
  }

  function explain(error) {
    if (error.code === 'permission-denied') return 'Oda dolu, süresi dolmuş veya işlem artık geçerli değil.';
    if (error.code === 'unavailable' || error.code === 'deadline-exceeded') return 'Sunucuya ulaşılamadı. Tekrar dene.';
    return error.message;
  }

  async function connect() {
    if (!await window.KL151.choice) throw Error('Profil bölümünden Google hesabıyla giriş yap.');
    sdk ??= Promise.all(['app', 'auth', 'firestore'].map(name =>
      import('https://www.gstatic.com/firebasejs/13.4.0/firebase-' + name + '.js')
    )).catch(error => { sdk = null; throw error; });
    const [app, auth, f] = await sdk;
    const user = auth.getAuth(app.getApp()).currentUser;
    if (!user || !user.providerData.some(provider => provider.providerId === 'google.com')) {
      throw Error('Google hesabıyla giriş yap.');
    }
    const db = f.getFirestore(app.getApp());
    return { uid: user.uid, f, db, profile: f.doc(db, 'duelProfilesV157', user.uid) };
  }

  const profileInput = $('klPlayerName');
  const profileNote = $('klPlayerNameStatus');
  let profileRequest = 0;

  function lockProfile(locked) {
    profileInput.disabled = $('klPlayerNameSave').disabled = locked;
  }

  async function loadProfile() {
    const request = ++profileRequest;
    lockProfile(true);
    profileInput.value = '';
    profileNote.textContent = 'Oyuncu adı yükleniyor…';
    try {
      const c = await connect();
      const profile = await c.f.getDocFromServer(c.profile);
      if (request !== profileRequest) return;
      profileInput.value = profile.data()?.name ?? '';
      profileNote.textContent = '';
      lockProfile(false);
    } catch (error) {
      if (request === profileRequest) profileNote.textContent = explain(error);
    }
  }

  window.addEventListener('kl-profile-enter', loadProfile);
  window.addEventListener('kl-profile-exit', () => { profileRequest++; });

  $('klPlayerNameForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (profileInput.disabled) return;
    const name = profileInput.value.trim().replace(/\s+/gu, ' ');
    if (!name || name.length > 24) {
      profileNote.textContent = '1–24 karakterlik bir oyuncu adı yaz.';
      return;
    }
    const request = ++profileRequest;
    lockProfile(true);
    profileNote.textContent = 'Kaydediliyor…';
    try {
      const c = await connect();
      await c.f.setDoc(c.profile, { name });
      if (request !== profileRequest) return;
      profileInput.value = name;
      profileNote.textContent = 'Oyuncu adın kaydedildi.';
    } catch (error) {
      if (request === profileRequest) profileNote.textContent = explain(error);
    } finally {
      if (request === profileRequest) lockProfile(false);
    }
  });

  function online(s) {
    return navigator.onLine && !s.cached && !s.ended;
  }

  function serverNow(s) {
    return performance.now() + s.offset;
  }

  function getRole(room, uid) {
    return room.host === uid ? 'hostState' : 'guestState';
  }

  function watch(connection, ref) {
    const s = { ...connection, ref, cached: true, writing: false, nextPulse: 0, nextTransition: 0, samples: [] };
    session = s;
    $('duelInput').value = ref.id;
    $('duelCode').textContent = ref.id;
    $('duelSetup').hidden = true;
    $('duelLobby').hidden = false;
    s.unsubscribe = s.f.onSnapshot(ref, { includeMetadataChanges: true }, snapshot => {
      if (session !== s || snapshot.metadata.hasPendingWrites) return;
      s.cached = snapshot.metadata.fromCache;
      if (snapshot.exists()) {
        const room = snapshot.data();
        if (!s.room?.guest && room.guest) s.nextPulse = 0;
        s.room = room;
        $('duelDeckLabel').textContent = 'Deste · ' + (room.level === 'mixed' ? 'Karışık' : room.level.replace(/^topic:/, ''));
        if (!s.cached) sampleClock(s, room);
        if (room.guest && !s.winListeners) watchWins(s, room);
      }
      else if (!s.cached) s.ended = true;
      tick();
    }, error => {
      if (session !== s) return;
      s.ended = true;
      $('duelError').textContent = explain(error);
      tick();
    });
    tick();
  }

  async function enter(create) {
    if (opening || session || !screenOpen()) return;
    opening = true;
    const request = ++generation;
    $('duelCreate').disabled = $('duelJoin').disabled = true;
    $('duelError').textContent = '';
    $('duelStatus').textContent = 'Sunucuya bağlanılıyor…';
    try {
      const c = await connect();
      if (request !== generation) return;
      let code = $('duelInput').value.trim();
      if (!create && !codePattern.test(code)) throw Error('6 haneli oda kodu gir.');
      const profile = await c.f.getDocFromServer(c.profile);
      if (request !== generation) return;
      c.name = profile.data()?.name;
      if (!c.name) throw Error('Önce Profil bölümünde oyuncu adını kaydet.');
      for (let attempt = 0; attempt < (create ? 5 : 1); attempt++) {
        if (request !== generation) return;
        if (create) code = String(100000 + crypto.getRandomValues(new Uint32Array(1))[0] % 900000);
        const ref = c.f.doc(c.db, collection, code);
        const duration = Number($('duelDuration').value);
        const level = $('duelLevel').value;
        try {
          const joined = await c.f.runTransaction(c.db, async tx => {
            if (request !== generation) return false;
            const snapshot = await tx.get(ref);
            if (request !== generation) return false;
            if (create) {
              if (snapshot.exists()) return false;
              tx.set(ref, {
                host: c.uid, guest: '', createdAt: c.f.serverTimestamp(), duration, level,
                countdown: game.countdownSeconds, recordWins: true,
                ...(level.startsWith('topic:') && { deckSize: game.deck(window.KL157Cards, level, code).length }),
                round: 1, startedAt: null, finishedAt: null, hostState: empty(), guestState: empty()
              });
            } else {
              if (!snapshot.exists()) throw Error('Oda bulunamadı.');
              const room = snapshot.data();
              if (room.host !== c.uid && room.guest !== c.uid) {
                if (room.guest) throw Error('Oda dolu.');
                tx.update(ref, { guest: c.uid });
              }
            }
            return true;
          });
          if (joined && request === generation) watch(c, ref);
          if (joined) return;
        } catch (error) {
          if (!create || error.code !== 'permission-denied') throw error;
        }
      }
      throw Error('Oda oluşturulamadı. V157 Firestore kurallarını kontrol et.');
    } catch (error) {
      if (request === generation) {
        $('duelStatus').textContent = '';
        $('duelError').textContent = explain(error);
      }
    } finally {
      if (request === generation) {
        opening = false;
        $('duelCreate').disabled = $('duelJoin').disabled = false;
      }
    }
  }

  function winRef(s, winner, loser) {
    return s.f.doc(s.db, 'duelWins', winner, 'against', loser);
  }

  function watchWins(s, room) {
    s.wins = {};
    $('duelHistory').textContent = 'Galibiyet geçmişi yükleniyor…';
    s.winListeners = [room.host, room.guest].map(uid => {
      const rival = uid === room.host ? room.guest : room.host;
      return s.f.onSnapshot(winRef(s, uid, rival), { includeMetadataChanges: true }, snap => {
        if (session !== s || snap.metadata.hasPendingWrites || (snap.metadata.fromCache && !snap.exists())) return;
        s.wins[uid] = snap.data()?.count ?? 0;
        render(s);
      }, () => { if (session === s) $('duelHistory').textContent = 'Galibiyet geçmişi yüklenemedi.'; });
    });
  }

  function transact(s, change) {
    return s.f.runTransaction(s.db, async tx => {
      if (session !== s) return false;
      const snapshot = await tx.get(s.ref);
      if (!snapshot.exists() || session !== s) return false;
      const room = snapshot.data();
      const patch = change(room, getRole(room, s.uid));
      if (!patch) return false;
      if (patch.finishedAt && room.hostState.score !== room.guestState.score) {
        const hostWon = room.hostState.score > room.guestState.score;
        const ref = winRef(s, hostWon ? room.host : room.guest, hostWon ? room.guest : room.host);
        tx.set(ref, { count: s.f.increment(1), code: s.ref.id, round: room.round }, { merge: true });
      }
      tx.update(s.ref, patch);
      return true;
    });
  }

  function sampleClock(s, room) {
    const probe = s.clockProbe;
    if (!probe) return;
    const timestamp = room[probe.role].seenAt?.toMillis();
    if (timestamp == null || timestamp === probe.previous) return;
    const received = performance.now();
    const latency = received - probe.sent;
    if (latency >= presenceWindow) return;
    s.clockProbe = null;
    const estimate = timestamp - (probe.sent + received) / 2;
    s.samples = s.samples.filter(sample => received - sample.received < 45000);
    s.samples.push({ estimate, latency, received });
    s.offset = s.samples.reduce((a, b) => b.latency <= a.latency ? b : a).estimate;
  }

  async function pulse(s) {
    if (s.pulsing || !navigator.onLine || performance.now() < s.nextPulse) return;
    s.pulsing = true;
    s.nextPulse = performance.now() + (s.samples.length < 3 ? 800 : pulseInterval);
    const room = s.room;
    const role = getRole(room, s.uid);
    s.clockProbe = { role, sent: performance.now(), previous: room[role].seenAt?.toMillis() };
    try {
      await s.f.updateDoc(s.ref, { [role + '.seenAt']: s.f.serverTimestamp() });
      if (session !== s) return;
      // A committed write also confirms connectivity while the listener catches up.
      s.cached = false;
      if (room.guest && s.name && room[role].name !== s.name) {
        await s.f.updateDoc(s.ref, { [role + '.seenAt']: s.f.serverTimestamp(), [role + '.name']: s.name });
      }
    } catch (error) {
      if (session === s && error.code === 'permission-denied') {
        $('duelError').textContent = 'Oda güncellemesi reddedildi. Profildeki oyuncu adını ve oda süresini kontrol et.';
      }
    } finally {
      s.pulsing = false;
    }
  }

  async function write(s, change, quiet = false) {
    if (session !== s || s.writing || !online(s)) return;
    s.writing = true;
    if (!quiet) $('duelError').textContent = '';
    render(s);
    try {
      return await transact(s, change);
    } catch (error) {
      if (session === s && !quiet) $('duelError').textContent = explain(error);
    } finally {
      s.writing = false;
      if (session === s) render(s);
    }
  }

  function fresh(player, now) {
    return player.seenAt && now - player.seenAt.toMillis() < presenceWindow;
  }

  function transition(s, now) {
    if (!Number.isFinite(now) || s.writing || !online(s) || performance.now() < s.nextTransition) return;
    const room = s.room;
    const phase = game.phase(room, now);
    const [host, guest] = [room.hostState, room.guestState];
    const canStart = room.guest && fresh(host, now) && fresh(guest, now) &&
      now < room.createdAt.toMillis() + roomWindow;
    let patch;
    if (phase === 'finalizing') {
      patch = { finishedAt: s.f.serverTimestamp() };
    } else if (canStart && phase === 'lobby' && host.ready && guest.ready) {
      patch = { startedAt: s.f.serverTimestamp() };
    } else if (canStart && phase === 'result' && host.rematch && guest.rematch) {
      patch = {
        round: room.round + 1, startedAt: s.f.serverTimestamp(), finishedAt: null,
        hostState: { ...empty(), seenAt: host.seenAt, ...('name' in host && { name: host.name }) },
        guestState: { ...empty(), seenAt: guest.seenAt, ...('name' in guest && { name: guest.name }) }
      };
    }
    if (!patch) return;
    s.nextTransition = performance.now() + 800;
    write(s, current => current.round === room.round && game.phase(current, serverNow(s)) === phase
      ? patch : null, true);
  }

  function vote(rematch) {
    const s = session;
    if (!s?.room) return;
    const round = s.room.round;
    write(s, (room, role) => {
      if (room.round !== round || !room.guest) return null;
      const field = rematch ? 'rematch' : 'ready';
      if (rematch ? !room.finishedAt : room.startedAt) return null;
      return { [role + '.' + field]: !room[role][field] };
    });
  }

  async function answer(s, round, count, selected, correct) {
    if (session !== s || s.feedback || !online(s) || s.room.round !== round ||
        game.phase(s.room, serverNow(s)) !== 'race') return;
    const role = getRole(s.room, s.uid);
    const progress = s.progress;
    if (!progress || progress.round !== round || progress.failed ||
        count !== Math.max(s.room[role].count, progress.next)) return;

    progress.next = count + 1;
    progress.pending++;
    s.feedback = { round, count, selected, correct, until: performance.now() + feedbackDuration };
    render(s);
    try {
      // Firestore queues writes from one client in order. Rules check the round,
      // consecutive question number and server deadline on every write.
      await s.f.updateDoc(s.ref, {
        round,
        [role + '.count']: count + 1,
        [role + '.score']: s.f.increment(Number(correct))
      });
    } catch (error) {
      progress.failed = true;
      if (session === s && s.progress === progress) $('duelError').textContent = explain(error);
    } finally {
      progress.pending--;
      if (session === s && s.progress === progress && progress.failed && !progress.pending) recoverProgress(s, progress);
    }
  }

  async function recoverProgress(s, progress) {
    if (progress.recovering || performance.now() < (progress.retryAt || 0)) return;
    progress.recovering = true;
    try {
      const snap = await s.f.getDocFromServer(s.ref);
      if (session !== s || s.progress !== progress || !snap.exists()) return;
      const room = snap.data();
      if (room.round !== progress.round) return;
      progress.next = room[getRole(room, s.uid)].count;
      progress.failed = false;
      s.feedback = null;
      render(s);
    } catch {
      progress.retryAt = performance.now() + 1500;
    } finally {
      progress.recovering = false;
    }
  }

  function render(s) {
    const room = s.room;
    const now = serverNow(s);
    const connected = online(s);
    const phase = room && (!room.startedAt || room.finishedAt || Number.isFinite(now)) ? game.phase(room, now) : '';
    $('duelReady').hidden = phase !== 'lobby' || !room.guest;
    $('duelRematch').hidden = phase !== 'result' || !connected ||
      now >= room.createdAt.toMillis() + roomWindow;
    $('duelScore').hidden = !room?.guest;
    $('duelHistory').hidden = !room?.guest;
    $('duelClock').hidden = phase !== 'countdown' && phase !== 'race';
    let questionVisible = false;

    let status;
    if (s.ended || (room && now >= room.createdAt.toMillis() + 20 * 60 * 1000)) {
      status = 'Oda kapandı. Yeni bir oda açabilirsin.';
      $('duelReady').hidden = $('duelRematch').hidden = $('duelClock').hidden = true;
    } else if (!room || !phase) {
      status = !navigator.onLine ? 'İnternet bağlantısı bekleniyor…' : room ? 'Yarış saati eşitleniyor…' : 'Oda yükleniyor…';
    } else {
      const role = getRole(room, s.uid);
      const player = room[role];
      const opponent = room[role === 'hostState' ? 'guestState' : 'hostState'];
      if (s.progress?.round !== room.round) {
        s.progress = { round: room.round, next: player.count, pending: 0 };
      }
      const nextIndex = Math.max(player.count, s.progress.next);
      if (s.feedback && (s.feedback.round !== room.round ||
          performance.now() >= s.feedback.until)) s.feedback = null;
      const eligible = !Number.isFinite(now) || now < room.createdAt.toMillis() + roomWindow;
      const start = room.startedAt ? game.startTime(room) : 0;
      const hostName = room.hostState.name || 'Oda sahibi';
      const guestName = room.guestState.name || 'Misafir';
      if (s.wins?.[s.uid] !== undefined && s.wins?.[room[role === 'hostState' ? 'guest' : 'host']] !== undefined) {
        const selfHost = s.uid === room.host;
        const rival = selfHost ? room.guest : room.host;
        $('duelHistory').textContent = 'Toplam galibiyet · ' + (selfHost ? hostName : guestName) + ' ' +
          s.wins[s.uid] + ':' + s.wins[rival] + ' ' + (selfHost ? guestName : hostName);
      }
      $('duelScore').textContent = hostName + ' ' + room.hostState.score + ' · ' + guestName + ' ' + room.guestState.score;
      $('duelReady').textContent = player.ready ? 'Hazır durumunu kaldır' : 'Hazırım';
      $('duelReady').disabled = !connected || !eligible || s.writing;
      $('duelRematch').textContent = player.rematch ? 'Rövanş isteğini geri al' : 'Rövanş iste';
      $('duelRematch').disabled = s.writing;
      if (phase === 'lobby') {
        status = !eligible ? 'Odanın başlatma süresi doldu.' : !room.guest
          ? 'Oda kodunu arkadaşınla paylaş.' : (player.ready ? 'Sen hazırsın' : 'Sen bekliyorsun') +
            ' · ' + (opponent.ready ? 'Rakip hazır' : 'Rakip bekliyor');
      } else if (phase === 'countdown') {
        $('duelClock').textContent = Math.ceil((start - now) / 1000);
        status = 'Yarış başlıyor';
      } else if (phase === 'race') {
        $('duelClock').textContent = Math.max(0, Math.ceil((start + room.duration * 1000 - now) / 1000)) + ' sn';
        status = s.progress.failed ? 'Cevaplar sunucuyla eşitleniyor…' : nextIndex >= (room.deckSize ?? game.limit) ? 'Soruların bitti. Sonuç bekleniyor…' : '';
        if (s.feedback || nextIndex < (room.deckSize ?? game.limit)) {
          renderQuestion(s, room, s.feedback?.count ?? nextIndex);
          questionVisible = true;
        }
      } else if (phase === 'finalizing') {
        status = 'Sonuç sunucuda kesinleşiyor…';
      } else {
        status = player.score === opponent.score ? 'Berabere!' :
          (room.hostState.score > room.guestState.score ? hostName : guestName) + ' kazandı!';
        if (opponent.rematch) status += ' Rakibin rövanş istiyor.';
        if (!eligible) status += ' Rövanş için yeni oda aç.';
      }
      if (!connected) status = 'Bağlantı yeniden kuruluyor…';
      else if (room.guest && eligible && !fresh(opponent, now) && phase !== 'finalizing') {
        status += ' Rakip bağlantısı bekleniyor.';
      }
    }
    $('duelQuestion').hidden = !questionVisible;
    const feedbackText = !questionVisible || !s.feedback ? '' : s.feedback.correct ? 'Doğru' : 'Yanlış';
    if ($('duelFeedback').textContent !== feedbackText) $('duelFeedback').textContent = feedbackText;
    if ($('duelStatus').textContent !== status) $('duelStatus').textContent = status;
  }

  function renderQuestion(s, room, index) {
    if (s.deckRound !== room.round) {
      s.deck = game.deck(window.KL157Cards, room.level, s.ref.id + ':' + room.createdAt.toMillis() + ':' + room.round);
      s.deckRound = room.round;
      s.questionIndex = -1;
    }
    const question = s.deck[index];
    const options = $('duelOptions');
    if (s.questionIndex !== index) {
      s.questionIndex = index;
      $('duelPosition').textContent = 'Soru ' + (index + 1) + ' / ' + (room.deckSize ?? game.limit);
      $('duelWord').textContent = question.word;
      options.replaceChildren(...question.options.map((label, option) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.onclick = () => answer(s, room.round, index, option, option === question.correct);
        return button;
      }));
    }
    [...options.children].forEach((button, option) => {
      button.disabled = !online(s) || s.progress.failed || Boolean(s.feedback);
      if (s.feedback && option === s.feedback.selected) {
        button.dataset.feedback = s.feedback.correct ? 'correct' : 'incorrect';
      } else {
        delete button.dataset.feedback;
      }
    });
  }

  function tick() {
    const s = session;
    if (!s || !screenOpen()) return;
    render(s);
    if (!s.room || s.ended) return;
    if (s.progress?.failed && !s.progress.pending && online(s)) recoverProgress(s, s.progress);
    if (serverNow(s) >= s.room.createdAt.toMillis() + 20 * 60 * 1000) return;
    transition(s, serverNow(s));
    pulse(s);
  }

  $('duelOpen').onclick = () => {
    window.showTab('duel');
    window.scrollTo(0, 0);
    $('duelTitle').focus();
  };
  $('duelProfile').onclick = () => $('klProfileOpen').click();
  $('duelClose').onclick = () => {
    window.showTab('quiz');
    window.scrollTo(0, 0);
    $('duelOpen').focus();
  };
  $('duelLeave').onclick = reset;
  $('duelCreate').onclick = () => enter(true);
  $('duelJoin').onclick = () => enter(false);
  $('duelReady').onclick = () => vote(false);
  $('duelRematch').onclick = () => vote(true);
  window.addEventListener('kl-duel-exit', reset);
  window.addEventListener('online', () => {
    if (session) {
      session.samples = [];
      session.nextPulse = 0;
    }
    tick();
  });
  window.addEventListener('offline', tick);
  setInterval(tick, 80);
})();
