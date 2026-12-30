'use strict';
(() => {
  const cfg = window.APP_CONFIG;
  // 저장된 로그인 링크(#access_token, #error)를 라우터보다 먼저 읽어 둔다.
  const linkError = new URLSearchParams(location.hash.slice(1)).get('error_description');
  const sb = window.supabase.createClient(cfg.url, cfg.key, { auth: { flowType: 'implicit' } });

  const root = document.getElementById('app');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const base = document.querySelector('base').href;
  const slug = decodeURIComponent(location.pathname.slice(new URL(base).pathname.length)).replace(/\/+$/, '');
  const isSubPage = slug !== '' && slug !== 'index.html';

  /* ---------- 아이콘과 조각 ---------- */
  const PATHS = {
    today: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>',
    plan: '<rect x="4" y="5" width="16" height="15" rx="4"/><path d="M4 10h16M9 3v4M15 3v4"/>',
    words: '<rect x="7" y="4" width="13" height="12" rx="3.5"/><path d="M4 9v7a4 4 0 0 0 4 4h8"/>',
    exam: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>',
    settings: '<path d="M4 8h9M18 8h2M4 16h2M11 16h9"/><circle cx="15.500" cy="8" r="2.500"/><circle cx="8.500" cy="16" r="2.500"/>',
    back: '<path d="M14.500 5.500 8 12l6.500 6.500"/>',
    next: '<path d="M9.500 5.500 16 12l-6.500 6.500"/>',
    star: '<path d="m12 4 2.400 5 5.600.700-4.100 3.800 1.100 5.500-5-2.800-5 2.800 1.100-5.500L4 9.700 9.600 9z"/>',
    sound: '<path d="M5 10v4h3l4 3.500v-11L8 10zM15.500 9.500a3.500 3.500 0 0 1 0 5M18 7a7 7 0 0 1 0 10"/>',
    text: '<path d="M5 7h14M5 12h14M5 17h9"/>',
    check: '<path d="m6 12.500 4 4 8-9"/>',
  };
  const icon = (n, s = 24) => `<svg aria-hidden="true" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${n === 'check' ? 2.6 : 1.8}" stroke-linecap="round" stroke-linejoin="round">${PATHS[n]}</svg>`;
  const ring = (size, sw, inner, target, id = '') => {
    const r = (size - sw) / 2, C = 2 * Math.PI * r, c = size / 2;
    const circle = (cls, extra = '') => `<circle class="${cls}" cx="${c}" cy="${c}" r="${r}" ${extra}/>`;
    return `<div class="ring" ${id && `id="${id}"`} data-c="${C}" style="width:${size}px;height:${size}px"><svg aria-hidden="true" viewBox="0 0 ${size} ${size}" fill="none" stroke-width="${sw}">${circle('track')}${target ? circle('goal', `stroke-dasharray="${C / 3} ${C}" stroke-dashoffset="${-C * 2 / 3}"`) : ''}${circle('bar', `stroke-linecap="round" stroke-dasharray="0 ${C}"`)}</svg><div class="ring-in">${inner}</div></div>`;
  };
  const setRing = (el, p) => {
    if (!el) return;
    const C = +el.dataset.c, bar = el.querySelector('.bar');
    bar.setAttribute('stroke-dasharray', `${C * Math.min(1, Math.max(0, p))} ${C}`);
    bar.style.opacity = p > 0 ? 1 : 0;
  };
  const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  let toastTimer;
  const toast = (m) => {
    const t = document.getElementById('toast');
    t.textContent = m; t.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 3200);
  };

  /* ---------- 내 기록: 기기에 먼저 쓰고 Supabase와 맞춘다 ---------- */
  const store = {
    uid: null, map: {}, dirty: new Set(), busy: null, timer: 0, state: 'ok',
    name() { return 'opic:' + this.uid; },
    open(uid) {
      this.uid = uid; this.map = {}; this.dirty = new Set(); this.state = 'ok';
      try { const s = JSON.parse(localStorage.getItem(this.name()) || '{}'); this.map = s.map || {}; this.dirty = new Set(s.dirty || []); } catch { /* 깨진 캐시는 버린다 */ }
    },
    save() { try { localStorage.setItem(this.name(), JSON.stringify({ map: this.map, dirty: [...this.dirty] })); } catch { /* 저장 공간이 없어도 서버 저장은 계속된다 */ } },
    get(k) { return this.map[k]?.v ?? null; },
    set(k, v) {
      this.map[k] = { v, t: Math.max(Date.now(), (this.map[k]?.t || 0) + 1) };
      this.dirty.add(k); this.save(); this.mark('wait');
      clearTimeout(this.timer); this.timer = setTimeout(() => this.sync(), 700);
    },
    mark(s) { this.state = s; const el = document.getElementById('sync'); if (el) el.textContent = SYNC[s]; },
    sync() { return this.busy ||= this.run().finally(() => { this.busy = null; }); },
    async run() {
      const uid = this.uid; if (!uid) return false;
      try {
        for (let from = 0; ; from += 1000) {
          const { data, error } = await sb.from('progress').select('key,value,t').order('key').range(from, from + 999);
          if (error) throw error;
          if (uid !== this.uid) return false;
          for (const r of data) if (!this.map[r.key] || r.t > this.map[r.key].t) { this.map[r.key] = { v: r.value, t: r.t }; this.dirty.delete(r.key); }
          if (data.length < 1000) break;
        }
        const keys = [...this.dirty].slice(0, 500), sent = keys.map((k) => ({ user_id: uid, key: k, value: this.map[k].v, t: this.map[k].t }));
        if (sent.length) {
          const { error } = await sb.from('progress').upsert(sent);
          if (error) throw error;
          if (uid !== this.uid) return false;
          for (const r of sent) if (this.map[r.key].t === r.t) this.dirty.delete(r.key);
        }
        this.save(); this.mark(this.dirty.size ? 'wait' : 'ok');
        if (this.dirty.size) { clearTimeout(this.timer); this.timer = setTimeout(() => this.sync(), 700); }
        return true;
      } catch { this.mark('fail'); return false; }
    },
  };
  const SYNC = { ok: '모두 저장됨', wait: '저장하는 중', fail: '저장 못 함. 인터넷이 연결되면 다시 저장합니다' };
  addEventListener('online', () => store.sync());
  document.addEventListener('visibilitychange', () => { if (!document.hidden && store.uid) store.sync(); });

  /* ---------- 학습 내용 ---------- */
  let days = [], frames = [], Q = {}, words = [];
  const TYPES = { 1: '묘사', 2: '습관과 순서', 3: '최근이나 첫 경험', 4: '기억에 남는 경험', 6: '질문하기', 7: '대안 제시', 8: '문제 해결 경험', 9: '비교', 10: '이슈' };
  function setContent(rows) {
    const m = Object.fromEntries(rows.map((r) => [r.key, r.data]));
    days = Object.keys(m).filter((k) => k.startsWith('day-')).sort().map((k) => m[k]);
    frames = m.frames || []; Q = {}; words = [];
    for (const d of days) for (const t of d.topics) {
      t.q.forEach((q, i) => {
        const [type, page, title, text, order, answer] = q;
        Q[`${t.key}-${i}`] = { id: `${t.key}-${i}`, day: d.day, topic: t, i, type, page, title, text, order: order.split(' → '), answer };
      });
      t.vocab.forEach(([en, ko], i) => words.push({ id: `${t.key}-${i}`, day: d.day, topic: t.name, en, ko }));
    }
  }
  const STEPS = {
    day: [['전날 답변 3개 다시 말하기', 15], ['질문 읽고 3줄 메모', 10], ['쓸 표현 5개 고르기', 5], ['기본 답변 말하기', 40], ['AL 핵심 답변 말하기', 30], ['녹음 듣고 고쳐 말하기', 20]],
    read: [['오늘 설명 읽기', 20], ['영어 문장 소리 내어 3번 읽기', 30], ['표현 외우기', 20], ['내 답변 말하고 녹음 듣기', 30]],
    review: [['묘사와 경험 문제 녹음하기', 50], ['비교와 이슈 문제 녹음하기', 40], ['막힌 문제에 표시하기', 20]],
    exam: [['모의고사 보기', 40], ['녹음 전부 듣기', 40], ['1분 미만과 시제 틀림 표시하기', 20]],
  };
  const stepsOf = (d) => STEPS[d.exam ? 'exam' : d.review ? 'review' : d.day <= 2 ? 'read' : 'day'];
  const conf = () => store.get('cfg') || {};
  const round = () => conf().round || 1;
  const sKey = (d, i) => `r${round()}:s:${d}:${i}`, qKey = (id) => `r${round()}:q:${id}`;
  const stepCount = (d) => stepsOf(d).filter((_, i) => store.get(sKey(d.day, i))).length;
  const dayDone = (d) => stepCount(d) === stepsOf(d).length;
  const qs = (d) => Object.values(Q).filter((q) => q.day === d.day);
  const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const diffDays = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  // 그날 할 일을 다 끝내야 다음 Day로 간다. 끝낸 날에는 그 Day에 머물고, 날짜가 바뀌면 넘어간다.
  const dKey = (n) => `r${round()}:d:${n}`;
  const todayNo = () => {
    const n = days.find((d) => !dayDone(d))?.day || 30;
    return n > 1 && store.get(dKey(n - 1)) === localDate() ? n - 1 : n;
  };
  const dayOf = (n) => days.find((d) => d.day === n);

  /* ---------- 소리와 녹음 ---------- */
  function speak(text, onend) {
    if (!('speechSynthesis' in window)) { toast('이 브라우저는 읽어 주기를 지원하지 않아요'); return; }
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/^Role play: /, ''));
    u.lang = 'en-US'; u.rate = conf().rate || 0.95;
    const v = speechSynthesis.getVoices().filter((x) => /^en[-_]US/i.test(x.lang));
    u.voice = v.find((x) => /natural|samantha|google/i.test(x.name)) || v[0] || null;
    if (onend) u.onend = onend;
    speechSynthesis.speak(u);
  }
  const hush = () => 'speechSynthesis' in window && speechSynthesis.cancel();
  const rec = {
    stream: null, mr: null, t0: 0, tick: 0, on: false, chunks: [],
    async mic() {
      if (this.stream) return true;
      try { this.stream = await navigator.mediaDevices.getUserMedia({ audio: true }); return true; } catch { return false; }
    },
    start(onTick) {
      this.chunks = []; this.mr = null;
      if (this.stream && window.MediaRecorder) {
        const mr = new MediaRecorder(this.stream), chunks = this.chunks;
        mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        mr.start(); this.mr = mr;
      }
      this.on = true; this.t0 = performance.now();
      this.tick = setInterval(() => onTick(this.secs()), 200); onTick(0);
    },
    secs() { return (performance.now() - this.t0) / 1000; },
    stop() {
      clearInterval(this.tick);
      if (!this.on) return Promise.resolve(null);
      this.on = false;
      const secs = this.secs(), mr = this.mr, chunks = this.chunks;
      if (!mr) return Promise.resolve({ secs, url: null });
      return new Promise((ok) => { mr.onstop = () => ok({ secs, url: chunks.length ? URL.createObjectURL(new Blob(chunks, { type: mr.mimeType })) : null }); mr.stop(); });
    },
    release() { this.stop(); this.stream?.getTracks().forEach((t) => t.stop()); this.stream = null; },
  };
  const player = new Audio();
  function play(url, btn, label = '녹음 듣기') {
    if (!player.paused && player.dataset.url === url) { player.pause(); return; }
    hush(); player.pause(); player.src = url; player.dataset.url = url;
    const done = () => { btn.querySelector('span').textContent = label; };
    player.onended = player.onpause = done;
    player.play().then(() => { btn.querySelector('span').textContent = '멈추기'; }, () => toast('녹음을 재생하지 못했어요'));
  }

  /* ---------- 화면 틀 ---------- */
  const NAV = [['today', '#/', '오늘'], ['plan', '#/plan', '일정'], ['words', '#/words', '표현'], ['exam', '#/exam', '시험'], ['settings', '#/settings', '설정']];
  const show = (html, nav, cls = '') => {
    root.innerHTML = `<main class="col ${cls}">${html}</main>${nav ? `<nav class="tabs" aria-label="메뉴">${NAV.map(([k, h, l]) => `<a href="${h}" ${k === nav ? 'aria-current="page"' : ''}>${icon(k)}${l}</a>`).join('')}</nav>` : ''}`;
  };
  // 온 화면으로 돌아간다. 주소로 바로 들어와 돌아갈 곳이 없으면 href로 간다.
  const topBar = (title) => `<div class="bar-top"><a class="round" data-back href="#/" aria-label="뒤로">${icon('back')}</a><h1>${title}</h1><i></i></div>`;
  const card = (html) => show(`<section class="glass gate">${html}</section>`, null, 'mid');

  /* ---------- 로그인 ---------- */
  let gate = 'login', me = null, user = null, recovering = false;
  const gateMsg = { text: linkError ? '링크가 만료됐거나 이미 사용됐어요. 다시 시도해 주세요.' : '', ok: false };
  function authView() {
    const f = {
      login: ['하루 하나씩,<br>1분 30초 말하기', 'OPIc 30일 학습', '로그인', '<button class="link" data-gate="signup">회원가입</button><button class="link" data-gate="forgot">비밀번호 찾기</button>'],
      signup: ['회원가입', '관리자가 승인하면 학습할 수 있어요', '가입하기', '<button class="link" data-gate="login">로그인으로 돌아가기</button>'],
      forgot: ['비밀번호 찾기', '가입한 이메일로 링크를 보내 드려요', '링크 받기', '<button class="link" data-gate="login">로그인으로 돌아가기</button>'],
      reset: ['새 비밀번호', '앞으로 사용할 비밀번호를 적어 주세요', '바꾸기', ''],
    }[gate];
    const pw = gate !== 'forgot', confirm = gate === 'signup' || gate === 'reset', email = gate !== 'reset';
    card(`<h1>${f[0]}</h1><p class="sub">${f[1]}</p><form id="auth">
      ${email ? '<input class="field" name="email" type="email" readonly required autocomplete="email" aria-label="이메일" placeholder="이메일">' : ''}
      ${pw ? `<input class="field" name="pw" type="password" readonly required minlength="${gate === 'login' ? 1 : 8}" autocomplete="${gate === 'login' ? 'current-password' : 'new-password'}" aria-label="비밀번호" placeholder="${gate === 'login' ? '비밀번호' : '비밀번호 8자 이상'}">` : ''}
      ${confirm ? '<input class="field" name="pw2" type="password" readonly required autocomplete="new-password" aria-label="비밀번호 확인" placeholder="비밀번호 확인">' : ''}
      ${gate === 'signup' ? '<p class="sub">비밀번호는 암호화되어 보관됩니다.</p>' : ''}
      <p class="msg ${gateMsg.ok ? 'good' : ''}" role="status">${esc(gateMsg.text)}</p>
      <button class="btn">${f[2]}</button></form><div class="links">${f[3]}</div>`);
  }
  const AUTH_ERR = { invalid_credentials: '이메일이나 비밀번호가 맞지 않아요.', weak_password: '더 긴 비밀번호를 사용해 주세요.', user_already_exists: '이미 가입된 이메일이에요. 로그인해 주세요.', same_password: '지금과 다른 비밀번호를 적어 주세요.', over_email_send_rate_limit: '메일을 너무 자주 요청했어요. 잠시 뒤 다시 해 주세요.', over_request_rate_limit: '시도가 너무 많아요. 잠시 뒤 다시 해 주세요.', signup_disabled: '지금은 가입을 받지 않아요.', email_address_not_authorized: '이 주소로는 확인 메일을 보낼 수 없어요. 관리자에게 알려 주세요.' };
  async function submitAuth(form) {
    const email = form.email?.value.trim(), password = form.pw?.value, b = form.querySelector('.btn');
    if (form.pw2 && form.pw2.value !== password) {
      form.querySelector('.msg').className = 'msg';
      form.querySelector('.msg').textContent = '비밀번호가 서로 달라요. 다시 확인해 주세요.';
      form.pw2.focus(); form.pw2.select(); return;
    }
    b.disabled = true; gateMsg.text = ''; gateMsg.ok = false;
    const back = base + (isSubPage ? slug : '');
    const r = await ({
      login: () => sb.auth.signInWithPassword({ email, password }),
      signup: () => sb.auth.signUp({ email, password, options: { emailRedirectTo: base } }),
      forgot: () => sb.auth.resetPasswordForEmail(email, { redirectTo: back }),
      reset: () => sb.auth.updateUser({ password }),
    })[gate]().catch((error) => ({ error }));
    // 이메일 확인 대신 관리자 승인으로 가입이 끝나므로, 세션이 없어도 승인 대기로 안내한다.
    if (r.error?.code === 'email_not_confirmed' || (gate === 'signup' && !r.error && !r.data.session)) { gate = 'login'; return waitView(true); }
    if (r.error) gateMsg.text = AUTH_ERR[r.error.code] || '연결하지 못했어요. 잠시 뒤 다시 해 주세요.';
    else if (gate === 'forgot') { gate = 'login'; gateMsg.ok = true; gateMsg.text = '가입된 이메일이면 곧 링크가 도착해요.'; }
    else if (gate === 'reset') { recovering = false; gate = 'login'; toast('비밀번호를 바꿨어요'); return enter(user); }
    else return; // 로그인되면 onAuthStateChange가 이어받는다
    authView();
    if (email && root.querySelector('[name=email]')) root.querySelector('[name=email]').value = email;
  }
  async function signOut() {
    if (store.uid && store.dirty.size) {
      await store.sync();
      if (store.dirty.size && !confirm('아직 저장되지 않은 기록이 있어요. 로그아웃하면 사라집니다. 로그아웃할까요?')) return;
    }
    if (store.uid) localStorage.removeItem(store.name());
    await sb.auth.signOut({ scope: 'local' });
  }

  async function enter(u) {
    user = u;
    if (isSubPage && !recovering) return subPage();
    if (!u) { store.uid = null; me = null; setContent([]); leave(); authView(); return; }
    if (recovering) { gate = 'reset'; authView(); return; }
    card('<p class="sub" role="status">불러오는 중</p>');
    const { data, error } = await sb.rpc('me');
    if (user?.id !== u.id) return;
    if (error) return retryView();
    me = data?.[0];
    if (!me) { await sb.auth.signOut({ scope: 'local' }); return; }
    if (me.status !== 'approved') return waitView();
    const res = await sb.from('content').select('key,data');
    if (user?.id !== u.id) return;
    if (res.error) return retryView();
    setContent(res.data); store.open(u.id); await store.sync();
    if (user?.id !== u.id) return;
    route();
  }
  const retryView = () => card('<h1>연결하지 못했어요</h1><p class="sub">인터넷 연결을 확인해 주세요.</p><button class="btn" data-act="reload">다시 시도</button>');
  function waitView(signedOut) {
    const wait = signedOut || me.status === 'pending';
    card(`<h1>${wait ? '관리자 승인을<br>기다리고 있어요' : '이용할 수 없는 계정이에요'}</h1><p class="sub">${wait ? '가입은 끝났습니다.<br>승인되면 로그인해서 바로 시작할 수 있어요.' : '궁금한 점은 관리자에게 물어봐 주세요.'}</p>${signedOut ? '<button class="btn" data-gate="login">로그인 화면으로</button>' : `${wait ? '<button class="btn" data-act="reload">다시 확인</button>' : ''}<button class="soft" data-act="signout">로그아웃</button>`}`);
  }
  // 로그인과 따로, 비밀번호만으로 여는 화면. 맞는지는 서버가 확인하고 요청마다 다시 검사한다.
  async function subPage(pin = '') {
    const call = (name, args) => sb.rpc(name, { slug, pin, ...args });
    const { data, error } = await call('open_page');
    if (error) return retryView();
    if (data.state === 'ok') return new Function('app', data.code)({ call, root, esc, toast, lock: () => subPage() });
    if (data.state === 'none') return card('<h1>없는 페이지예요</h1><p class="sub">주소를 다시 확인해 주세요.</p><a class="btn" href="./">처음으로</a>');
    if (data.state === 'locked') return card('<h1>잠시 잠겼어요</h1><p class="sub">비밀번호를 여러 번 틀렸습니다.<br>1시간 안에 다시 열려요.</p><button class="btn" data-act="reload">다시 확인</button>');
    card(`<h1>비밀번호를 입력해 주세요</h1><form id="pin"><input class="field mask" name="pin" type="text" inputmode="numeric" autocomplete="off" required aria-label="비밀번호" placeholder="비밀번호"><p class="msg" role="status">${data.state === 'wrong' ? '비밀번호가 맞지 않아요.' : ''}</p><button class="btn">확인</button></form>`);
    root.querySelector('[name=pin]').focus();
  }

  /* ---------- 오늘 ---------- */
  const PACE = '오늘 할 일을 다 끝내야 다음 Day로 넘어가요.<br>쉬는 날에는 일정도 그대로 멈춰요.';
  function setupView() {
    const c = conf();
    card(`<h1>30일 학습을<br>시작할까요?</h1><p class="sub">${PACE}</p><form id="setup"><label class="lab">시험일 (정해졌다면)<input class="field" type="date" name="test" value="${esc(c.test || '')}"></label><button class="btn">시작하기</button></form>`);
  }
  function todayView() {
    const n = todayNo(), d = dayOf(n), steps = stepsOf(d), c = conf();
    const next = qs(d).find((q) => !store.get(qKey(q.id)));
    const left = c.test ? diffDays(localDate(), c.test) : null;
    const rest = days.filter((x) => !dayDone(x)).length, done = dayDone(d);
    const pace = left > 0 ? `시험까지 ${left}일, 남은 학습 ${rest}일` : left === 0 ? '오늘이 시험일이에요' : '';
    show(`<header class="head"><p class="sub">${new Intl.DateTimeFormat('ko', { month: 'long', day: 'numeric', weekday: 'long' }).format(new Date())}</p><h1 class="big">${esc(d.title)}</h1></header>
      <div class="split"><div class="stack">${ring(156, 15, `<b>Day ${n}</b><span class="sub" id="cnt"></span>`, false, 'dayring')}
      ${pace ? `<p class="on-wall">${pace}</p>` : ''}${left > 0 && rest > left ? `<p class="sub">시험 전에 다 끝내려면 ${rest - left}일치를 앞당겨야 해요</p>` : ''}
      <p class="${done ? 'on-wall' : 'sub'}">${!done ? PACE : n < 30 ? '오늘 학습을 끝냈어요.<br>다음 Day는 내일 열려요.' : '30일을 모두 끝냈어요.<br>일정에서 2회차를 시작할 수 있어요.'}</p></div>
      <div class="stack"><section class="glass list">${steps.map(([t, m], i) => `<label class="step"><input type="checkbox" data-step="${n}:${i}" ${store.get(sKey(n, i)) ? 'checked' : ''}><span class="dot">${icon('check', 18)}</span><span class="grow">${t}</span><span class="sub">${m}분</span></label>`).join('')}</section>
      <a class="btn" href="${d.exam ? '#/exam' : d.review || !next ? `#/day/${n}` : `#/q/${next.id}`}">${d.exam ? '모의고사 보러 가기' : d.review ? '복습 문제 보기' : next ? '이어서 연습하기' : '오늘 내용 다시 보기'}</a>
      ${d.exam || d.review ? '' : `<a class="soft" href="#/day/${n}">오늘 내용 전체 보기</a>`}
${done && n < 30 ? `<button class="soft" data-act="ahead">Day ${n + 1} 미리 하기</button>` : ''}</div></div>`, 'today');
    drawDay(d);
  }
  function drawDay(d) {
    const n = stepCount(d), all = stepsOf(d).length, el = document.getElementById('dayring');
    if (!el) return;
    setRing(el, n / all); document.getElementById('cnt').textContent = n === all ? '모두 끝' : `${all}개 중 ${n}개`;
  }

  /* ---------- 일정과 하루 ---------- */
  let picked = 0;
  function planView() {
    const t = todayNo(), sel = dayOf(picked || t), r = round(), list = qs(sel), done = list.filter((q) => store.get(qKey(q.id))).length;
    show(`${topBar('30일 일정')}
      <div class="seg">${[1, 2].map((x) => `<button data-round="${x}" aria-pressed="${x === r}">${x}회차</button>`).join('')}</div>
      ${r === 2 ? '<p class="on-wall">모범답변을 펼치지 않고 1분 30초를 채워 보세요</p>' : ''}
      <section class="glass cal">${days.map((d) => `<button data-day="${d.day}" class="${dayDone(d) ? 'done' : ''} ${d.day === t ? 'now' : ''} ${d.day === sel.day ? 'sel' : ''}" aria-label="${d.day}일차 ${esc(d.title)}${dayDone(d) ? ', 완료' : ''}">${d.day}</button>`).join('')}</section>
      <section class="glass pick"><p class="sub">Day ${sel.day}</p><h2>${esc(sel.title)}</h2><p class="sub">${esc(sel.focus)}</p>${list.length ? `<p class="sub">질문 ${list.length}개 중 ${done}개 완료</p>` : ''}<a class="btn" href="#/day/${sel.day}">열기</a></section>`, 'plan');
  }
  const noteHtml = (n) => `<section class="glass note"><h2>${esc(n.h)}</h2>${n.items.map(([a, b]) => n.en ? `<button class="line" data-say="${esc(a)}"><b lang="en">${esc(a)}</b><span class="sub">${esc(b)}</span></button>` : `<div class="line"><b>${esc(a)}</b><span class="sub">${esc(b)}</span></div>`).join('')}</section>`;
  const qRow = (q) => `<a class="row" href="#/q/${q.id}"><span class="dot ${store.get(qKey(q.id)) ? 'on' : ''}">${icon('check', 18)}</span><span class="grow"><b>${esc(q.title)}</b><span class="sub">${TYPES[q.type]}${q.type >= 8 ? ', AL 핵심' : ''}</span></span>${store.get('star:' + q.id) ? `<span class="starred" title="다시 볼 문제">${icon('star', 20)}</span>` : ''}${icon('next', 20)}</a>`;
  function reviewPicks() {
    const key = `r${round()}:review`, saved = store.get(key);
    if (saved) return saved.map((id) => Q[id]).filter(Boolean);
    const early = Object.values(Q).filter((q) => q.day >= 3 && q.day <= 12), tops = [...new Set(early.map((q) => q.topic))];
    const pick = (l) => l[Math.floor(Math.random() * l.length)];
    const out = tops.flatMap((t) => [pick(early.filter((q) => q.topic === t && q.type <= 2)), pick(early.filter((q) => q.topic === t && [3, 4].includes(q.type)))]).filter(Boolean);
    const hard = early.filter((q) => q.type >= 9).sort(() => Math.random() - 0.5).slice(0, 5);
    store.set(key, [...out, ...hard].map((q) => q.id));
    return [...out, ...hard];
  }
  function dayView(n) {
    const d = dayOf(n); if (!d) return location.replace('#/plan');
    const stars = d.exam ? Object.values(Q).filter((q) => store.get('star:' + q.id)) : [];
    const group = (h, l) => l.length ? `<section class="glass list"><h2>${esc(h)}</h2>${l.map(qRow).join('')}</section>` : '';
    show(`<div class="bar-top"><a class="round" data-back href="#/plan" aria-label="뒤로">${icon('back')}</a><span>Day ${n}</span><i></i></div>
      <header class="head"><h1>${esc(d.title)}</h1><p class="sub">${esc(d.focus)}</p></header>
      ${(d.notes || []).map(noteHtml).join('')}
      ${d.review ? group('오늘 다시 말할 문제', reviewPicks()) : ''}
      ${d.topics.map((t) => group(t.name, qs(d).filter((q) => q.topic === t))).join('')}
      ${d.exam ? `<a class="btn" href="#/exam">모의고사 보러 가기</a>${group('다시 볼 문제', stars)}` : ''}
      ${words.some((w) => w.day === n) ? `<a class="soft" href="#/words" data-deck="${n}">이날 표현 외우기</a>` : ''}`, 'plan');
  }

  /* ---------- 문제 연습 ---------- */
  let cur = null;
  function qView(id) {
    const q = Q[id]; if (!q) return location.replace('#/plan');
    cur = { q, url: null };
    const n = q.topic.q.length, next = Q[`${q.topic.key}-${q.i + 1}`], prev = Q[`${q.topic.key}-${q.i - 1}`];
    show(`<div class="bar-top"><a class="round" data-back href="#/day/${q.day}" aria-label="뒤로">${icon('back')}</a><span>${esc(q.topic.name)}, ${q.i + 1} / ${n}</span><button class="round" data-act="star" aria-pressed="${!!store.get('star:' + id)}" aria-label="다시 볼 문제로 표시">${icon('star')}</button></div>
      <header class="head"><p class="sub">${TYPES[q.type]}${q.page ? `, 교재 ${q.page}쪽` : ''}</p><h1 class="ask" lang="en">${esc(q.text)}</h1></header>
      <button class="soft fit" data-act="sayq">${icon('sound', 22)}질문 듣기</button>
      <div class="split top"><section class="glass speak">${ring(208, 18, '<b class="clock" id="clock">0:00</b><span class="sub" id="hint">1분부터 목표 구간</span>', true, 'timer')}
        <button class="btn" data-act="rec" id="recbtn">녹음하며 말하기</button><button class="soft" data-act="playback" id="pb" hidden><span>녹음 듣기</span></button></section>
      <div class="stack"><section class="glass order"><h2>말할 순서</h2><ol>${q.order.map((o) => `<li>${esc(o)}</li>`).join('')}</ol></section>
        <details class="glass"><summary>모범답변</summary><p class="answer" lang="en">${esc(q.answer)}</p><button class="soft fit" data-act="saya">${icon('sound', 22)}답변 듣기</button></details>
        <details class="glass" ${store.get('memo:' + id) ? 'open' : ''}><summary>내 답변</summary><textarea id="memo" rows="7" maxlength="6000" aria-label="내 답변" placeholder="내 이야기로 바꿔 적어 보세요">${esc(store.get('memo:' + id) || '')}</textarea><p class="sub" id="sync">${SYNC[store.state]}</p></details>
        <button class="btn toggle" data-act="done" id="done"></button><div class="pair">${prev ? `<a class="soft" href="#/q/${prev.id}">이전 문제</a>` : ''}${next ? `<a class="soft" href="#/q/${next.id}">다음 문제</a>` : `<a class="soft" href="#/day/${q.day}">Day ${q.day} 목록</a>`}</div></div></div>`, 'plan');
    drawDone(); setRing(document.getElementById('timer'), 0);
  }
  function drawDone() {
    const on = !!store.get(qKey(cur.q.id)), b = document.getElementById('done');
    b.setAttribute('aria-pressed', on); b.innerHTML = on ? `${icon('check', 22)}교재 없이 말했어요` : '교재 없이 말했다면 누르기';
  }
  const goalText = (s) => s < 60 ? `${Math.ceil(60 - s)}초 뒤 목표 구간` : s < 90 ? '목표 구간' : '이제 마무리하세요';
  function drawClock(s) {
    const el = document.getElementById('clock'); if (!el) return;
    el.textContent = mmss(s); document.getElementById('hint').textContent = goalText(s); setRing(document.getElementById('timer'), s / 90);
  }
  async function toggleRec(b) {
    const mine = cur;
    if (rec.on) {
      const r = await rec.stop(); rec.release();
      if (mine !== cur) return;
      b.textContent = '다시 녹음하기'; b.classList.remove('stop');
      document.getElementById('hint').textContent = r.secs < 60 ? `목표까지 ${Math.ceil(60 - r.secs)}초 모자랐어요` : r.secs <= 95 ? '좋은 길이예요' : '조금 길었어요';
      if (cur.url) URL.revokeObjectURL(cur.url);
      cur.url = r.url; document.getElementById('pb').hidden = !r.url;
      return;
    }
    hush(); player.pause(); b.disabled = true;
    const ok = await rec.mic(); b.disabled = false;
    if (mine !== cur) return rec.release();
    if (!ok) toast('마이크를 쓸 수 없어 시간만 잽니다. 브라우저의 마이크 권한을 확인해 주세요');
    b.textContent = '멈추기'; b.classList.add('stop'); document.getElementById('pb').hidden = true;
    rec.start((s) => { drawClock(s); if (s >= 180) toggleRec(b); });
  }

  /* ---------- 표현 ---------- */
  const deck = { tab: 'card', scope: 'today', list: [], i: 0, open: false };
  const scopeWords = () => words.filter((w) => deck.scope === 'today' ? w.day === todayNo() : deck.scope === 'all' ? true : w.day === +deck.scope);
  function newDeck() { deck.list = scopeWords().filter((w) => !store.get('w:' + w.id)).sort(() => Math.random() - 0.5); deck.i = 0; deck.open = false; }
  function wordsView() {
    if (deck.scope === 'today' && !scopeWords().length) deck.scope = 'all';
    const all = scopeWords(), known = all.filter((w) => store.get('w:' + w.id)).length, w = deck.list[deck.i];
    const sel = `<select class="field" id="scope" aria-label="범위">${words.some((x) => x.day === todayNo()) ? `<option value="today">오늘 (Day ${todayNo()})</option>` : ''}<option value="all">30일 전체</option>${days.filter((d) => words.some((x) => x.day === d.day)).map((d) => `<option value="${d.day}">Day ${d.day}, ${esc(d.title)}</option>`).join('')}</select>`;
    const body = {
      card: () => w ? `<button class="glass flip" data-act="flip" aria-expanded="${deck.open}"><span class="sub">${esc(w.topic)}, ${deck.i + 1} / ${deck.list.length}</span><span class="face"><span class="${deck.open ? 'ko' : 'en'}">${esc(w.ko)}</span>${deck.open ? `<span class="en" lang="en">${esc(w.en)}</span>` : ''}</span><span class="sub">${deck.open ? '' : '영어로 말해 본 뒤 눌러 보세요'}</span></button>
        <div class="pair">${deck.open ? '<button class="soft" data-know="0">헷갈려요</button><button class="btn" data-know="1">외웠어요</button>' : '<button class="btn" data-act="flip">영어 보기</button>'}</div>${deck.open ? `<button class="soft fit" data-say="${esc(w.en)}">${icon('sound', 22)}발음 듣기</button>` : ''}`
        : `<section class="glass gate"><h2>${known === all.length ? '이 범위는 다 외웠어요' : '한 바퀴 돌았어요'}</h2><p class="sub">${all.length}개 중 ${known}개를 외웠습니다</p>${known < all.length ? '<button class="btn" data-act="redeck">헷갈리는 것만 다시</button>' : ''}</section>`,
      list: () => `<section class="glass list">${all.map((x) => `<div class="row"><input type="checkbox" class="native" data-word="${x.id}" id="w${x.id}" ${store.get('w:' + x.id) ? 'checked' : ''}><label class="dot" for="w${x.id}" aria-label="외웠음">${icon('check', 18)}</label><button class="line grow" data-say="${esc(x.en)}"><b lang="en">${esc(x.en)}</b><span class="sub">${esc(x.ko)}</span></button></div>`).join('')}</section>`,
      frame: () => frames.map((f) => `<section class="glass note"><h2>${esc(f.h)}</h2><p class="sub">${esc(f.order)}</p>${f.lines.map(([a, b]) => `<button class="line" data-say="${esc(a)}"><b lang="en">${esc(a)}</b><span class="sub">${esc(b)}</span></button>`).join('')}</section>`).join(''),
    }[deck.tab]();
    const prevCard = deck.tab === 'card' && deck.i > 0 ? '<button class="link" data-act="prevcard">이전 카드</button>' : '';
    show(`${topBar('표현')}<div class="seg">${[['card', '카드'], ['list', '목록'], ['frame', '답변 틀']].map(([k, l]) => `<button data-tab="${k}" aria-pressed="${deck.tab === k}">${l}</button>`).join('')}</div>${deck.tab === 'frame' ? '' : sel}${body}${prevCard}`, 'words');
    const s = document.getElementById('scope'); if (s) s.value = deck.scope;
  }

  /* ---------- 모의고사 ---------- */
  const exam = { on: false, list: [], i: 0, phase: '', res: [], end: 0, timer: 0, heard: 0, text: false };
  function buildExam() {
    const mix = (a) => a.map((v) => [Math.random(), v]).sort((x, y) => x[0] - y[0]).map((x) => x[1]);
    const tops = mix([...new Set(Object.values(Q).map((q) => q.topic))].filter((t) => !['intro', 'grammar', 'rp0'].includes(t.key)));
    const of = (t, ...ty) => mix(Object.values(Q).filter((q) => q.topic === t && ty.includes(q.type)));
    const last = tops.find((t) => of(t, 9).length && of(t, 10).length);
    const rp = tops.find((t) => of(t, 6).length && of(t, 7).length && of(t, 8).length);
    const combos = tops.filter((t) => t !== last && of(t, 1, 2, 3, 4).length >= 3).slice(0, 3).flatMap((t) => of(t, 1, 2, 3, 4).slice(0, 3).sort((a, b) => a.type - b.type));
    return [Q['intro-0'], ...combos, of(rp, 6)[0], of(rp, 7)[0], of(rp, 8)[0], of(last, 9)[0], of(last, 10)[0]].filter(Boolean);
  }
  const mocks = () => Object.keys(store.map).filter((k) => k.startsWith('mock:') && store.get(k)).sort().reverse();
  function examHome() {
    show(`${topBar('모의고사')}<section class="glass gate">${ring(120, 12, '<b>15</b><span class="sub">문제</span>', false, 'er')}<p class="sub">자기소개, 콤보 세트 3개, 롤플레이,<br>비교와 이슈까지 40분 안에 답합니다.<br>질문이 끝나면 녹음이 시작돼요.</p><button class="btn" data-act="examstart">시작하기</button></section>
      ${mocks().length ? `<section class="glass list"><h2>지난 기록</h2>${mocks().map((k) => { const m = store.get(k), short = m.q.filter((x) => x.s < 60).length; return `<a class="row" href="#/result/${k.slice(5)}"><span class="grow"><b>${new Intl.DateTimeFormat('ko', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(+k.slice(5))}</b><span class="sub">${m.q.length}문제 답변, 1분 미만 ${short}개, 시제 틀림 ${m.q.filter((x) => x.x).length}개</span></span>${icon('next', 20)}</a>`; }).join('')}</section>` : ''}`, 'exam');
    setRing(document.getElementById('er'), 1);
  }
  async function examStart(b) {
    b.disabled = true; hush();
    if (!await rec.mic()) toast('마이크를 쓸 수 없어 시간만 잽니다');
    if (location.hash !== '#/exam') return rec.release();
    Object.assign(exam, { on: true, list: buildExam(), i: 0, res: [], end: Date.now() + 24e5, id: Date.now() });
    examAsk();
    exam.timer = setInterval(() => { const el = document.getElementById('left'), s = Math.max(0, (exam.end - Date.now()) / 1000); if (el) el.textContent = mmss(s); if (!s) examFinish(); }, 500);
  }
  function examAsk() { exam.phase = 'ask'; exam.heard = 0; exam.text = false; examDraw(); examSay(); }
  function examSay() { const i = exam.i; exam.heard++; examDraw(); speak(exam.list[i].text, () => { if (exam.on && exam.i === i && exam.phase === 'ask') setTimeout(() => exam.on && exam.i === i && exam.phase === 'ask' && examAnswer(), 700); }); }
  function examDraw() {
    const q = exam.list[exam.i], ask = exam.phase === 'ask';
    show(`<header class="head"><div class="pips" aria-hidden="true">${exam.list.map((_, i) => `<i class="${i < exam.i ? 'past' : i === exam.i ? 'now' : ''}"></i>`).join('')}</div><h1 class="big">${exam.i + 1}번</h1><p class="sub">${ask ? '질문을 들어 보세요' : '답변을 녹음하고 있어요'}</p>${exam.text ? `<p class="ask" lang="en">${esc(q.text)}</p>` : ''}</header>
      <section class="glass speak">${ring(224, 18, '<b class="clock" id="clock">0:00</b><span class="sub" id="hint">1분부터 목표 구간</span>', true, 'timer')}<div class="pair"><button class="soft" data-act="examhear" ${ask && exam.heard < 2 ? '' : 'disabled'}>${icon('sound', 22)}다시 듣기</button><button class="soft" data-act="examtext" ${exam.text ? 'disabled' : ''}>${icon('text', 22)}글로 보기</button></div></section>
      <div class="stack"><button class="btn ${ask ? '' : 'stop'}" data-act="${ask ? 'examanswer' : 'examnext'}">${ask ? '바로 답변하기' : '답변 끝내기'}</button><p class="sub">전체 남은 시간 <span id="left">${mmss((exam.end - Date.now()) / 1000)}</span></p><button class="link" data-act="examquit">그만두기</button></div>`, null, 'exam');
    setRing(document.getElementById('timer'), 0);
    if (!ask) drawClock(rec.secs());
  }
  function examAnswer() { if (exam.phase !== 'ask') return; hush(); exam.phase = 'answer'; rec.start(drawClock); examDraw(); }
  async function examNext() {
    if (exam.phase !== 'answer') return; exam.phase = 'save';
    const r = await rec.stop(); if (!exam.on) return;
    exam.res.push({ id: exam.list[exam.i].id, s: Math.round(r.secs), url: r.url });
    if (++exam.i >= exam.list.length) examFinish(true); else examAsk();
  }
  async function examFinish(saved) {
    if (!exam.on) return; exam.on = false; clearInterval(exam.timer); hush();
    if (!saved && exam.phase === 'answer') { const r = await rec.stop(); exam.res.push({ id: exam.list[exam.i].id, s: Math.round(r.secs), url: r.url }); }
    rec.release();
    if (!exam.res.length) return route();
    store.set('mock:' + exam.id, { q: exam.res.map(({ id, s }) => ({ id, s, x: 0 })) });
    location.hash = '#/result/' + exam.id;
  }
  function resultView(id) {
    const m = store.get('mock:' + id); if (!m) return location.replace('#/exam');
    const live = +id === exam.id;
    show(`<div class="bar-top"><a class="round" data-back href="#/exam" aria-label="뒤로">${icon('back')}</a><span>모의고사 결과</span><i></i></div><header class="head"><h1>${m.q.filter((x) => x.s >= 60).length}문제를 1분 넘게 말했어요</h1><p class="sub">${live ? '녹음은 이 화면을 새로 열면 사라져요. 지금 들어 보세요.' : '녹음은 저장하지 않아 시간과 표시만 남아 있어요.'}</p></header>
      <section class="glass list">${m.q.map((x, i) => { const q = Q[x.id]; return q ? `<div class="res"><a href="#/q/${x.id}"><b>${i + 1}. ${esc(q.topic.name)}, ${esc(q.title)}</b></a><span class="sub">${mmss(x.s)}${x.s < 60 ? ', 1분 미만' : ''}</span><div class="acts">${live && exam.res[i]?.url ? `<button class="mini" data-play="${i}"><span>듣기</span></button>` : ''}<button class="mini" data-tense="${i}" aria-pressed="${!!x.x}">시제 틀림</button><button class="mini" data-star="${x.id}" aria-pressed="${!!store.get('star:' + x.id)}">다시 볼 문제</button></div></div>` : ''; }).join('')}</section>`, 'exam');
  }

  /* ---------- 설정 ---------- */
  function settingsView() {
    const c = conf(), stars = Object.values(Q).filter((q) => store.get('star:' + q.id));
    show(`${topBar('설정')}<p class="sub">${esc(user.email)}</p><section class="glass gate"><form id="setup"><label class="lab">시험일<input class="field" type="date" name="test" value="${esc(c.test || '')}"></label><label class="lab">읽어 주는 속도<select class="field" name="rate">${[[0.8, '느리게'], [0.95, '보통'], [1.1, '빠르게']].map(([v, l]) => `<option value="${v}" ${(c.rate || 0.95) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label><button class="btn">저장</button></form></section>
      ${stars.length ? `<section class="glass list"><h2>다시 볼 문제</h2>${stars.map(qRow).join('')}</section>` : ''}
      <button class="soft" data-act="signout">로그아웃</button><p class="on-wall" id="sync" role="status">${SYNC[store.state]}</p>`, 'settings');
  }

  /* ---------- 라우터와 이벤트 ---------- */
  function leave() {
    hush(); player.pause(); rec.release();
    if (cur?.url) URL.revokeObjectURL(cur.url);
    cur = null;
    if (exam.on) { exam.on = false; clearInterval(exam.timer); }
  }
  function route() {
    if (!store.uid || me?.status !== 'approved' || recovering) return;
    leave(); scrollTo(0, 0);
    if (!days.length) return card('<h1>아직 학습 내용이 없어요</h1><p class="sub">관리자가 내용을 넣으면 여기에 나옵니다.</p><button class="soft" data-act="signout">로그아웃</button>');
    if (!conf().start) return setupView();
    const [, p = '', a = ''] = location.hash.split('/');
    ({ '': todayView, plan: planView, day: () => dayView(+a), q: () => qView(a), words: () => { newDeck(); wordsView(); }, exam: examHome, result: () => resultView(a), settings: settingsView }[p] || todayView)();
  }
  const trail = [location.hash];
  addEventListener('hashchange', () => {
    if (trail.length > 1 && trail[trail.length - 2] === location.hash) trail.pop(); else trail.push(location.hash);
    route();
  });

  const ACT = {
    ahead: () => { store.set(dKey(todayNo()), 'ahead'); todayView(); scrollTo(0, 0); },
    reload: () => enter(user), signout: signOut,
    star: (b) => { const k = 'star:' + cur.q.id, on = !store.get(k); store.set(k, on ? 1 : null); b.setAttribute('aria-pressed', on); toast(on ? '다시 볼 문제에 넣었어요' : '다시 볼 문제에서 뺐어요'); },
    sayq: () => speak(cur.q.text), saya: () => speak(cur.q.answer), rec: toggleRec, playback: (b) => play(cur.url, b),
    done: () => { const k = qKey(cur.q.id); store.set(k, store.get(k) ? null : 1); drawDone(); },
    prevcard: () => { deck.i--; deck.open = false; wordsView(); },
    flip: () => { deck.open = !deck.open; wordsView(); }, redeck: () => { newDeck(); wordsView(); },
    examstart: examStart, examhear: examSay, examtext: () => { exam.text = true; examDraw(); }, examanswer: examAnswer, examnext: examNext,
    examquit: () => { if (confirm('모의고사를 그만둘까요? 지금까지의 답변은 남지 않아요.')) { leave(); route(); } },
  };
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-back]') && trail.length > 1) { e.preventDefault(); return history.back(); }
    const b = e.target.closest('button, a[data-deck]'); if (!b) return;
    const d = b.dataset;
    if (d.act) ACT[d.act](b);
    else if (d.gate) { gate = d.gate; gateMsg.text = ''; authView(); }
    else if (d.say) speak(d.say);
    else if (d.round) { store.set('cfg', { ...conf(), round: +d.round }); planView(); }
    else if (d.day) { picked = +d.day; planView(); root.querySelector(`[data-day="${picked}"]`).focus(); }
    else if (d.deck) { deck.scope = d.deck; deck.tab = 'card'; }
    else if (d.tab) { deck.tab = d.tab; wordsView(); }
    else if (d.know) { if (d.know === '1') store.set('w:' + deck.list[deck.i].id, 1); deck.i++; deck.open = false; wordsView(); }
    else if (d.play) play(exam.res[+d.play].url, b, '듣기');
    else if (d.star) { const k = 'star:' + d.star, on = !store.get(k); store.set(k, on ? 1 : null); b.setAttribute('aria-pressed', on); }
    else if (d.tense) { const k = 'mock:' + location.hash.split('/')[2], m = structuredClone(store.get(k)); m.q[+d.tense].x ^= 1; store.set(k, m); b.setAttribute('aria-pressed', !!m.q[+d.tense].x); }
  });
  root.addEventListener('change', (e) => {
    const d = e.target.dataset;
    if (d.step) { const [n, i] = d.step.split(':').map(Number); const was = dayDone(dayOf(n));
      store.set(sKey(n, i), e.target.checked ? 1 : null);
      const now = dayDone(dayOf(n));
      if (was === now) return drawDay(dayOf(n));
      store.set(dKey(n), now ? localDate() : null); todayView(); // 끝냈을 때와 되돌렸을 때 안내를 바꾼다
      root.querySelector(`[data-step="${n}:${i}"]`)?.focus();
    }
    else if (d.word) store.set('w:' + d.word, e.target.checked ? 1 : null);
    else if (e.target.id === 'scope') { deck.scope = e.target.value; newDeck(); wordsView(); }
  });
  // 브라우저가 저장된 비밀번호를 미리 채우지 않도록 잠가 두고, 폼을 만지는 순간 푼다.
  const unlock = (e) => e.target.closest('#auth')?.querySelectorAll('[readonly]').forEach((i) => { i.readOnly = false; });
  root.addEventListener('pointerdown', unlock);
  root.addEventListener('focusin', unlock);
  let memoTimer;
  root.addEventListener('input', (e) => {
    if (e.target.id !== 'memo') return;
    const k = 'memo:' + cur.q.id, v = e.target.value;
    clearTimeout(memoTimer); store.set(k, v || null);
  });
  root.addEventListener('submit', (e) => {
    if (e.target.id === 'auth') { e.preventDefault(); submitAuth(e.target); }
    if (e.target.id === 'pin') { e.preventDefault(); e.target.querySelector('.btn').disabled = true; subPage(e.target.pin.value); }
    if (e.target.id === 'setup') {
      e.preventDefault(); const f = e.target, first = !conf().start;
      store.set('cfg', { ...conf(), start: conf().start || localDate(), test: f.test.value || null, ...(f.rate ? { rate: +f.rate.value } : {}) });
      if (first) route(); else toast('저장했어요');
    }
  });

  card('<p class="sub" role="status">불러오는 중</p>');
  let seen;
  sb.auth.onAuthStateChange((ev, session) => {
    if (ev === 'PASSWORD_RECOVERY') recovering = true;
    const u = session?.user || null;
    if (ev !== 'PASSWORD_RECOVERY' && seen === (u?.id || null)) return; // 토큰 갱신은 화면을 바꾸지 않는다
    seen = u?.id || null;
    if (/access_token|error/.test(location.hash)) history.replaceState(null, '', location.pathname);
    setTimeout(() => enter(u)); // 콜백 안에서 바로 요청하면 잠금이 걸린다
  });
})();
