// ======================================================================
// LLDB Live - Main Logic (Final Fixed Version)
// ======================================================================

// --- Configuration & Constants ---
const API_URL = "https://script.google.com/macros/s/AKfycbzy7CNn83anQMEsvNxyK3zHMtTRtjHk6XZ-jWBNllRNxcXv41hKw-TenGoGjfpps6rLUw/exec";
const CACHE_KEY = 'lldb_data_v4_1_update_history_v6';
const AIKO_BIRTH = new Date(1975, 10, 22); // 1975/11/22

// ★修正(2026-12-14): 詳細シートはbody直下へ移動するため、モーダルもbody直下へ上げてシートより前面に出す

// ★修正(2026-12-14): ジャケット小画像は一時的な読込失敗で1回再試行してから隠す
window.jacketRetryThumb = function (img) {
  if (!img.dataset.retried) {
    img.dataset.retried = '1';
    const src = img.src;
    setTimeout(() => { img.src = src + (src.includes('?') ? '&' : '?') + 'retry=1'; }, 1200);
  } else {
    img.style.visibility = 'hidden';
  }
};

function liftModal(el) {
  if (el && el.parentNode !== document.body) document.body.appendChild(el);
}


// 配色定義 (A1: 全ファイル共通パレット。CSS側の :root トークンと同値)
const THEME_COLORS = {
  BRAND: '#E63946',
  BRAND_DARK: '#C1273B',
  POP:   '#FF6B6B',
  ROCK:  '#54A0FF',
  ALOHA: '#FFC048',
  EVENT: '#B2BEC3',
  PINK:  '#FF69B4', // aiko-pink
  SUCCESS: '#1F7A6F',
  SUCCESS_LIGHT: '#E0F2F1',
  WARNING: '#D97706',
  ERROR: '#B4232A',
  INFO: '#0284C7',
  TEXT: '#334155',
  TEXT_MUTED: '#64748B',
  TEXT_FAINT: '#94A3B8',
  BORDER: '#E2E8F0',
  BORDER_STRONG: '#CBD5E1',
  SURFACE_MUTED: '#F1F5F9',
  GRAY:  '#94A3B8',
  BG_GRAY: '#E2E8F0',
  BG_GRAY_ALPHA: 'rgba(226, 232, 240, 0.8)'
};

// --- Global State ---
let userUserData = { attendedLives: {} };

let appInitializedResolver;
const appInitializedPromise = new Promise(resolve => {
  appInitializedResolver = resolve;
});

let animationFinishedResolver;
const animationFinishedPromise = new Promise(resolve => {
  animationFinishedResolver = resolve;
});

let hasCheckedTodayEvents = false;
let allLiveRecords = [], 
    songStats = {},                      
    songStatsNoMedley = {},
    songLastYears = {},
    songLastYearsNoMedley = {},
    songSortState = 'count-desc', 
    patternStats = {}, 
    albumData = [], 
    songData = {}, 
    historyData = [], 
    listData = [], 
    anniversaryQueue = [];
let chartInstances = {};

let selectedVenueInfo = null;
let currentDisplayingRecord = null;
let lastScrollPosition = 0;
let isLoadingFinished = false;
let isFullDataLoaded = false; // 全データの読み込み完了を管理するフラグ
let loadingEmojiInterval = null; // ★追加: 読み込みアニメーション用タイマー
let isVoteRankingLoaded = false; // ★追加: 投票ランキングの取得状態
let voteRankingCache = null; // ★追加: 投票ランキングの前回結果（即時表示用）
let liveSortAsc = false; // ★C7: 公演リストの並び順（false=新しい順）

// --- Initialization ---

document.addEventListener('DOMContentLoaded', () => {
    const CURRENT_VERSION = 'v7.0.0'; 
    const VERSION_KEY = 'lldb_installed_version';
    
    const savedVersion = localStorage.getItem(VERSION_KEY);

    if (savedVersion !== CURRENT_VERSION) {
        console.log(`Version Updated: ${savedVersion} -> ${CURRENT_VERSION}`);
        localStorage.clear();
        localStorage.setItem(VERSION_KEY, CURRENT_VERSION);
    }

  let isCachedLoaded = false;
  try {
    const cachedData = localStorage.getItem(CACHE_KEY);
    if (cachedData) {
      JSON.parse(cachedData);
      isCachedLoaded = true;
    }
  } catch (e) {
    console.warn("Cache check failed:", e);
  }

  startLoadingAnimation(isCachedLoaded ? 'smart' : 'normal');

// ★追加: ローディング画面をタップしたらアニメーションをスキップ
const loadingContainer = document.getElementById('loading-container');
if (loadingContainer) {
  loadingContainer.addEventListener('click', skipLoadingAnimation);
}

  try { if (typeof lucide !== 'undefined') lucide.createIcons(); } catch(e) {}
  try { setupRandomTriggers(); } catch(e) {}

  loadAllData(isCachedLoaded);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
       console.log("App resumed. Checking events...");
       setTimeout(checkTodayEvents, 1500);
    }
  });

  Promise.all([appInitializedPromise, animationFinishedPromise])
    .then(() => {
      finishLoading();
    })
    .catch(e => {
      console.error("Loading process failed:", e);
      finishLoading();
    });

  // ★追加: モーダル表示中は裏側のスクロールを止める
// （CSSの overscroll-behavior だけでは、モーダルの中身が短くて
// 　内側スクロールが発生しない場合に裏側へ伝わってしまうため）
const modalIds = ['modal-overlay', 'memo-modal', 'song-detail-modal'];
const isAnyModalOpen = () => modalIds.some(id => {
  const el = document.getElementById(id);
  return el && el.style.display === 'flex';
});
const updateModalScrollLock = () => {
  document.body.style.overflow = isAnyModalOpen() ? 'hidden' : '';
};
modalIds.forEach(id => {
  const el = document.getElementById(id);
  if (el) {
    new MutationObserver(updateModalScrollLock).observe(el, { attributes: true, attributeFilter: ['style'] });
  }
});
document.addEventListener('touchmove', (e) => {
  if (!isAnyModalOpen()) return;
  if (e.target.closest('.modal-content')) return;
  e.preventDefault();
}, { passive: false });

// ★追加：子画面の準備が完了したら、親画面にユーザーデータを要求する
window.parent.postMessage({ type: 'requestUserData' }, '*');
});

// --- Data Loading & Caching ---

function saveToCache(data) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
  } catch (e) {
    console.warn("Cache save failed:", e);
    if (e.name === 'QuotaExceededError' || e.message.includes('quota')) {
       console.log("Clearing old cache...");
       localStorage.clear(); 
       try {
         localStorage.setItem(CACHE_KEY, JSON.stringify(data));
       } catch (e2) {
         console.error("Retry failed. App will run without cache.", e2);
       }
    }
  }
}

async function loadAllData(useCache = false) {
  // キャッシュがあればそれを最優先（最速）
  if (useCache) {
      try {
          const cachedRaw = localStorage.getItem(CACHE_KEY);
          if (cachedRaw) {
              const cachedData = JSON.parse(cachedRaw);
              console.log("Loaded from cache.");
              // キャッシュデータは「完全版」とみなしてフル描画
              initializeApp(cachedData, true);
              return; 
          }
      } catch (e) {
          console.warn("Cache load failed, falling back to fetch", e);
      }
  }

  // キャッシュがない場合: Cloudflareから一括で読み込みを実行
  try {
    // Cloudflareから爆速で全データを一括取得
    console.log("Fetching full data from Cloudflare...");
    const cfUrl = "https://lldb.noki-dochibi.workers.dev/";
    const response = await fetch(cfUrl);
    if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
    const fullData = await response.json();

    if (fullData.status === 'error') throw new Error(fullData.message);

    // 全データが一瞬で届くので、そのまま完全版として画面を更新
    initializeApp(fullData, true);
    
    // その後、裏側でキャッシュに保存する
    setTimeout(() => saveToCache(fullData), 100);
    
    // 追加：もし詳細画面を開きっぱなしなら、最新データ（セトリ）で再表示する
    if (document.body.classList.contains('detail-view') && currentDisplayingRecord) {
        const latestRec = allLiveRecords.find(r => r.date === currentDisplayingRecord.date);
        if (latestRec) {
            showLiveDetail(latestRec);
        }
    }
    console.log("Full data loaded and merged.");

  } catch (error) {
      handleError(error); 
  }
}

// --- Loading Animation & Transition ---

function startLoadingAnimation(mode) {
  // Cloudflare化でデータ取得が爆速になったため、Smart/Normal問わず、
  // 演出としてテンポ良く表示されるように全体的に秒数を短縮
  const delays = (mode === 'smart') 
    ? [{ id: 'loading-text-1', delay: 0 }, { id: 'loading-text-2', delay: 200 }, { id: 'loading-text-3', delay: 400 }, { id: 'loading-text-4', delay: 600 }, { id: 'loading-text-5', delay: 800 }]
    : [{ id: 'loading-text-1', delay: 500 }, { id: 'loading-text-2', delay: 1200 }, { id: 'loading-text-3', delay: 1900 }, { id: 'loading-text-4', delay: 2600 }, { id: 'loading-text-5', delay: 3200 }];
  
  delays.forEach(item => {
            setTimeout(() => {
              const element = document.getElementById(item.id);
              if (element) {
                  // 強制的に表示させるためのスタイルを複数適用
                  element.classList.remove('opacity-0');
                  element.classList.remove('hidden'); 
                  element.style.opacity = '1';
                  element.style.display = 'inline'; // ← inlineに変更（これで横並びになります）
                  element.style.visibility = 'visible';
              }
            }, item.delay);
          });

  setTimeout(() => {
    if (animationFinishedResolver) animationFinishedResolver();
  }, (mode === 'smart' ? 1200 : 4000)); // アニメーション終了の合図も短縮
}

// ★追加: タップでローディングアニメーションをスキップする
// アニメーション完了の合図だけを先に出す。データ読み込みが終わっていない場合は、
// 読み込みが終わった時点で finishLoading が呼ばれるので、
// 読み込み途中の画面が表示されることはない。
function skipLoadingAnimation() {
if (isLoadingFinished) return;
if (animationFinishedResolver) animationFinishedResolver();
}

function finishLoading() {
  if (isLoadingFinished) return;
  isLoadingFinished = true;

  startConfetti();
  const loadingDiv = document.getElementById('loading-container');
  if (loadingDiv) {
      loadingDiv.classList.add('fade-out');
      setTimeout(() => { loadingDiv.style.display = 'none'; }, 500);
  }
  const mainContent = document.getElementById('main-content');
  if (mainContent) {
    mainContent.style.opacity = '1';
  }
  // 起動直後の重複チェックを削除
}

// isFullLoad引数を追加: trueなら全機能有効化、falseならリスト表示のみ
function initializeApp(data, isFullLoad = true) {
  // フラグ設定はデータ分析後に行うため、ここでは削除しました

  allLiveRecords = data.liveRecords || [];
  // 以下のデータはStep1では空の可能性があるため安全策をとる
  albumData = data.albumData || [];
  songData = data.songData || {};
  historyData = data.historyData || []; 
  listData = data.listData || [];

  const updateEl = document.getElementById('last-update-date');
if (updateEl) {
  // ★修正: 楽曲・会場タブの注記と書式を統一する
  try {
      let baseDate = null;
      if (data.lastUpdate) {
          const d = new Date(data.lastUpdate);
          if (!isNaN(d.getTime())) baseDate = d;
      }
      if (!baseDate) {
          // 日付の計算も楽曲タブと揃え、セトリ未登録の未来公演は除く
          baseDate = allLiveRecords
              .filter(rec => (rec.songCount || 0) > 0)
              .reduce((latest, rec) => {
                  const d = new Date(rec.date);
                  return d > latest ? d : latest;
              }, new Date(0));
      }
      if (baseDate && !isNaN(baseDate.getTime())) {
          updateEl.textContent = `※${baseDate.getFullYear()}/${('0' + (baseDate.getMonth() + 1)).slice(-2)}/${('0' + baseDate.getDate()).slice(-2)} 時点`;
      }
  } catch(e) { console.error(e); }
}

// ★追加: 楽曲・会場タブに「何月何日時点」の注意書きを表示（セトリ未登録の未来公演は除く）
try {
  const asofLatest = allLiveRecords
    .filter(rec => (rec.songCount || 0) > 0)
    .reduce((latest, rec) => {
      const d = new Date(rec.date);
      return d > latest ? d : latest;
    }, new Date(0));
  if (!isNaN(asofLatest.getTime())) {
    const asofText = `※${asofLatest.getFullYear()}/${('0' + (asofLatest.getMonth() + 1)).slice(-2)}/${('0' + asofLatest.getDate()).slice(-2)} 時点`;
    const songNote = document.getElementById('song-asof-note');
    if (songNote) songNote.textContent = asofText;
    const venueNote = document.getElementById('venue-asof-note');
    if (venueNote) venueNote.textContent = asofText;
  }
} catch(e) { console.error(e); }

// フィルタの準備とリスト表示はStep1でも必ず行う
populateFilters(allLiveRecords);

  
  const searchInput = document.getElementById('search-input');
  if (searchInput && !searchInput.hasAttribute('data-listener-attached')) {
    setupEventListeners();
    searchInput.setAttribute('data-listener-attached', 'true');
  }

  applyFilters();
  checkOrientation();
  window.addEventListener('resize', checkOrientation);

  // ★追加: 読み込み中表示を出す（Step1のときのみ実行）
  if (!isFullLoad) {
renderSongRanking();
renderPatternStats();
renderVenueRanking();
renderVenueCategorySummary();
renderRecordsTab();
}

  // 【重要】以下の重い処理は、全データが揃っている時(isFullLoad=true)のみ実行
  if (isFullLoad) {
      analyzeSongStats(allLiveRecords);
      analyzePatterns(allLiveRecords);
      
      // ★修正: 分析が終わったこのタイミングでフラグを立てる
      isFullDataLoaded = true;
      if (document.querySelector('.tab-item.active')?.dataset.tab === 'home') renderHome();
      songTitleSetCache = null;
      checkNewLives();
      if (pendingRoute) { const r = pendingRoute; pendingRoute = null; openRoute(r); }
      if (loadingEmojiInterval) {
          clearInterval(loadingEmojiInterval);
          loadingEmojiInterval = null;
      }

      if (historyData.length > 0) {
          renderHistoryTab();
      }

      // 修正①: 今見ているタブのグラフだけを最優先で描画する
      const activeTab = document.querySelector('.tab-item.active');
      if (activeTab) {
          const tabId = activeTab.dataset.tab;
          // 各描画関数の中で「データ読み込み中なら中断」というガードを入れているので、
          // ここではシンプルに必要なものだけを呼び出します。
          if (tabId === 'song') {
              renderSongRanking();
              renderLiveCountChart();
              renderTotalLiveCategorySummary();
} else if (tabId === 'venue') {
renderVenueRanking();
renderVenueLiveCountChart();
renderVenueCategorySummary();
} else if (tabId === 'pattern') {
              renderPatternStats();
              renderIntervalRanking(); // ★追加: 秘蔵期間ランキング
              renderCurrentIntervalRanking(); // ★追加: 更新中の秘蔵ランキング
              renderAlbumChart();
              fetchAndRenderVoteRanking(); // ★追加
          } else if (tabId === 'records') {
              renderRecordsTab();
          }
      }
      
      // 修正②: 「今日は何の日」を表示
      setTimeout(() => checkTodayEvents(true), 500);
  }
  
  if (appInitializedResolver) appInitializedResolver();
}
// --- Helper Functions ---

function formatTourName(name) {
  if (!name) return "";
  let n = name;
  
  n = n.split(/[〜~]/)[0];
  
  if (n.match(/Love Like (Pop|Rock|Aloha)/i)) {
      n = n.replace(/Love Like /i, '');
      n = n.replace(/ vol\.?/i, ''); 
      n = n.replace(/追加公演/g, ''); 
      n = n.trim();
      n = n.replace(/\s+/g, '');
  }
  return n.trim();
}

// -----------------------------------------------------------
// Chart & Visualization
// -----------------------------------------------------------

const chartCommonOptions = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: { legend: { display: false } },
  scales: {
    x: { ticks: { font: { size: 10 } } },
    y: { ticks: { font: { size: 10 } } }
  }
};

function renderAlbumChart() {
  const canvas = document.getElementById('album-chart');
  if (!canvas || !albumData.length) return;
  // すでにStep2のデータでグラフ作成済みなら何もしない
  if (isFullDataLoaded && chartInstances.album && !canvas.dataset.needsUpdate) return;
  canvas.removeAttribute('data-needs-update');
  if (chartInstances.album) {
    chartInstances.album.destroy();
    chartInstances.album = null;
  }
  chartInstances.album = new Chart(canvas, {
    type: 'bar',
    data: {
      labels: albumData.map(item => item.albumName),
      datasets: [{
        label: '演奏回数',
        data: albumData.map(item => item.playCount),
        backgroundColor: 'rgba(255, 105, 180, 0.8)',
        borderColor: 'rgba(255, 105, 180, 1)',
        borderWidth: 1,
        borderRadius: 4
      }]
    },
    options: {
      ...chartCommonOptions,
      indexAxis: 'y',
      plugins: {
        legend: { display: false },
        datalabels: {
          color: 'white',
          anchor: 'end',
          align: 'start',
          offset: 4,
          font: { weight: 'bold', size: 11 },
          formatter: (value) => value > 0 ? value : ''
        }
      },
      scales: {
        x: { beginAtZero: true, ticks: { font: { size: 10 } } },
        y: { ticks: { font: { size: 10 }, autoSkip: false } }
      }
    },
    plugins: [ChartDataLabels]
  });
}

function renderLiveCountChart() {
  const canvas = document.getElementById('live-count-chart');
  if (!canvas) return;
  
  // ★修正: 曲を選択した時にグラフが反映されるよう、再描画ブロック処理を削除しました
  // if (isFullDataLoaded && chartInstances.liveCount && !canvas.dataset.needsUpdate) return;
  // canvas.removeAttribute('data-needs-update');

  if (chartInstances.liveCount) chartInstances.liveCount.destroy();

  const songToSearch = document.getElementById('song-search-input').value.trim();
  const isMedleyIncluded = document.getElementById('medley-toggle').checked;

  const years = [];
  const breakdown = { pop: {}, rock: {}, aloha: {}, other: {}, total: {} };
  
  allLiveRecords.forEach(rec => {
    if(!rec.year) return;
    if(!breakdown.total[rec.year]) {
      years.push(rec.year);
      breakdown.total[rec.year] = 0;
      breakdown.pop[rec.year] = 0;
      breakdown.rock[rec.year] = 0;
      breakdown.aloha[rec.year] = 0;
      breakdown.other[rec.year] = 0;
    }
    breakdown.total[rec.year]++;
  });
  years.sort((a,b) => a - b);

  allLiveRecords.forEach(rec => {
    if(!rec.year) return;
    
    let isCounted = false;

    if (songToSearch) {
      let inMedley = false;
      let count = 0;
      rec.setlist.forEach(s => {
        if (s === '__MEDLEY_START__') { inMedley = true; return; }
        if (s === '__MEDLEY_END__') { inMedley = false; return; }
        if (!isMedleyIncluded && inMedley) return;
        
        const clean = s.replace(/_アンコール/g, '').replace(/#\d+$/g, '').trim();
        if (clean.toLowerCase() === songToSearch.toLowerCase()) count++;
      });
      if(count > 0) isCounted = true;
    } else {
      isCounted = true;
    }

    if (isCounted) {
      const shortName = (rec.shortTourName || '').toLowerCase();
      if (shortName.includes('llp')) breakdown.pop[rec.year]++;
      else if (shortName.includes('llr')) breakdown.rock[rec.year]++;
      else if (shortName.includes('lla')) breakdown.aloha[rec.year]++;
      else breakdown.other[rec.year]++;
    }
  });

  const getDatalabelsConfig = () => ({
    display: (ctx) => {
      const dsIndex = ctx.datasetIndex;
      const dataIndex = ctx.dataIndex;
      const datasets = ctx.chart.data.datasets;
      if (datasets[dsIndex].data[dataIndex] === 0) return false;
      for (let i = dsIndex + 1; i <= 3; i++) {
        if (datasets[i].data[dataIndex] > 0) return false;
      }
      return true;
    },
    color: 'gray', anchor: 'end', align: 'end', offset: -2,
    font: { size: 10, weight: 'bold' },
    formatter: (value, ctx) => {
      const idx = ctx.dataIndex;
      const ds = ctx.chart.data.datasets;
      return ds[0].data[idx] + ds[1].data[idx] + ds[2].data[idx] + ds[3].data[idx];
    }
  });

  const datalabelsConfig = getDatalabelsConfig();

  const datasets = [
    { label: 'Pop', data: years.map(y => breakdown.pop[y]), backgroundColor: THEME_COLORS.POP, stack: 'stack1', borderRadius: 2, datalabels: datalabelsConfig },
    { label: 'Rock', data: years.map(y => breakdown.rock[y]), backgroundColor: THEME_COLORS.ROCK, stack: 'stack1', borderRadius: 2, datalabels: datalabelsConfig },
    { label: 'Aloha', data: years.map(y => breakdown.aloha[y]), backgroundColor: THEME_COLORS.ALOHA, stack: 'stack1', borderRadius: 2, datalabels: datalabelsConfig },
    { label: 'Other', data: years.map(y => breakdown.other[y]), backgroundColor: THEME_COLORS.EVENT, stack: 'stack1', borderRadius: 2, datalabels: datalabelsConfig }
  ];

  if (songToSearch) {
    datasets.push({
      label: '未演奏',
      data: years.map(y => {
        const played = breakdown.pop[y] + breakdown.rock[y] + breakdown.aloha[y] + breakdown.other[y];
        return Math.max(0, breakdown.total[y] - played);
      }),
      backgroundColor: THEME_COLORS.BG_GRAY_ALPHA,
      borderColor: THEME_COLORS.BG_GRAY_ALPHA,
      borderWidth: 1,
      stack: 'stack1',
      datalabels: { display: false }
    });
  }

  chartInstances.liveCount = new Chart(canvas, {
    type: 'bar',
    data: { labels: years, datasets: datasets },
    plugins: [ChartDataLabels],
    options: {
      ...chartCommonOptions,
      scales: {
        x: { stacked: true, ticks: { font: { size: 10 }, maxRotation: 90, minRotation: 90, autoSkip: false } },
        y: { stacked: true, beginAtZero: true, min: 0, ticks: { font: { size: 10 }, stepSize: 5 } }
      }
    }
  });
}

function renderTotalLiveCategorySummary(targetSong = null) {
  // 文言更新
  const labelEl = document.getElementById('song-stats-label');
  if (labelEl) labelEl.textContent = targetSong ? `「${targetSong}」の演奏公演数` : '全ライブ開催回数';

  let targetRecords = allLiveRecords;
  
  if (targetSong) {
    const isMedleyIncluded = document.getElementById('medley-toggle').checked;
    targetRecords = allLiveRecords.filter(rec => {
      let count = 0;
      let inMedley = false;
      rec.setlist.forEach(s => {
        if (s === '__MEDLEY_START__') { inMedley = true; return; }
        if (s === '__MEDLEY_END__') { inMedley = false; return; }
        if (!isMedleyIncluded && inMedley) return;
        const clean = s.replace(/_アンコール/g, '').replace(/#\d+$/g, '').trim();
        if (clean === targetSong) count++;
      });
      return count > 0;
    });
  }

  const totalCount = targetRecords.length;
  document.getElementById('total-held-lives').textContent = totalCount;
  const banner = document.getElementById('selected-song-banner');
  if (banner) {
    if (targetSong) {
      banner.innerHTML = `<span class="font-bold text-gray-800">🎵 ${targetSong}</span><span class="text-sm text-gray-500 ml-2">${totalCount}公演で演奏</span><button class="fav-song-btn ${isFavSong(targetSong) ? 'fav-on' : ''}" onclick="toggleFavSong('${targetSong.replace(/'/g, "\\'")}', this)">${isFavSong(targetSong) ? '★ お気に入り' : '☆ お気に入り'}</button><button class="songhelper-link" onclick="requestSongHelper('${targetSong.replace(/'/g, "\\'")}')">🎧 SongHelperで歌詞を見る</button>`;
      banner.style.display = 'block';
    } else {
      banner.style.display = 'none';
    }
  }

  const counts = { pop: 0, rock: 0, aloha: 0, other: 0 };
 targetRecords.forEach(rec => {
    const shortName = (rec.shortTourName || '').toLowerCase();
    if (shortName.includes('llp')) counts.pop++;
    else if (shortName.includes('llr')) counts.rock++;
    else if (shortName.includes('lla')) counts.aloha++;
    else counts.other++;
  });

  // 改修: 色指定をクラス名に変更 (CSSで定義)
  document.getElementById('live-category-counts').innerHTML = `
    <div class="grid grid-cols-2 gap-x-2 gap-y-1 text-base">
      <p class="text-pop truncate">・Pop: ${counts.pop}</p>
      <p class="text-aloha truncate">・Aloha: ${counts.aloha}</p>
      <p class="text-rock truncate">・Rock: ${counts.rock}</p>
      <p class="text-event truncate">・Event: ${counts.other}</p>
    </div>
  `;

  const canvas = document.getElementById('live-category-doughnut');
  if (!canvas) return;
  
  if (chartInstances.liveCategory) chartInstances.liveCategory.destroy();

  chartInstances.liveCategory = new Chart(canvas, {
    type: 'doughnut',
    data: {
      labels: ['Pop', 'Rock', 'Aloha', 'Other'],
      datasets: [{
        data: [counts.pop, counts.rock, counts.aloha, counts.other],
        backgroundColor: [THEME_COLORS.POP, THEME_COLORS.ROCK, THEME_COLORS.ALOHA, THEME_COLORS.EVENT],
        borderWidth: 0
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '70%',
      plugins: { legend: { display: false }, tooltip: { enabled: false } }
    }
  });
}

function renderVenueLiveCountChart() {
const canvas = document.getElementById('venue-live-count-chart');
if (!canvas) return;
if (chartInstances.venueLiveCount) chartInstances.venueLiveCount.destroy();

const years = [];
const breakdown = { pop: {}, rock: {}, aloha: {}, other: {}, total: {} };

allLiveRecords.forEach(rec => {
if(!rec.year) return;
if(!breakdown.total[rec.year]) {
years.push(rec.year);
breakdown.total[rec.year] = 0;
breakdown.pop[rec.year] = 0;
breakdown.rock[rec.year] = 0;
breakdown.aloha[rec.year] = 0;
breakdown.other[rec.year] = 0;
}
breakdown.total[rec.year]++;
});
years.sort((a,b) => a - b);

allLiveRecords.forEach(rec => {
if(!rec.year) return;
let isMatch = true;
if (selectedVenueInfo) {
isMatch = false;
if (selectedVenueInfo.type === 'venue') {
const venueKey = rec.region === 'オンライン' ? 'オンライン' : `${normalizeVenue(rec.venue, rec.date)} (${rec.region})`;
if (venueKey === selectedVenueInfo.name) isMatch = true;
} else if (selectedVenueInfo.type === 'region') {
if (rec.region === selectedVenueInfo.name) isMatch = true;
}
}

if (isMatch) {
const shortName = (rec.shortTourName || '').toLowerCase();
if (shortName.includes('llp')) breakdown.pop[rec.year]++;
else if (shortName.includes('llr')) breakdown.rock[rec.year]++;
else if (shortName.includes('lla')) breakdown.aloha[rec.year]++;
else breakdown.other[rec.year]++;
}
});

const getDatalabelsConfig = () => ({
display: (ctx) => {
const dsIndex = ctx.datasetIndex;
const dataIndex = ctx.dataIndex;
const datasets = ctx.chart.data.datasets;
if (datasets[dsIndex].data[dataIndex] === 0) return false;
for (let i = dsIndex + 1; i <= 3; i++) {
if (datasets[i].data[dataIndex] > 0) return false;
}
return true;
},
color: 'gray', anchor: 'end', align: 'end', offset: -2,
font: { size: 10, weight: 'bold' },
formatter: (value, ctx) => {
const idx = ctx.dataIndex;
const ds = ctx.chart.data.datasets;
return ds[0].data[idx] + ds[1].data[idx] + ds[2].data[idx] + ds[3].data[idx];
}
});

const datalabelsConfig = getDatalabelsConfig();

const datasets = [
{ label: 'Pop', data: years.map(y => breakdown.pop[y]), backgroundColor: THEME_COLORS.POP, stack: 'stack1', borderRadius: 2, datalabels: datalabelsConfig },
{ label: 'Rock', data: years.map(y => breakdown.rock[y]), backgroundColor: THEME_COLORS.ROCK, stack: 'stack1', borderRadius: 2, datalabels: datalabelsConfig },
{ label: 'Aloha', data: years.map(y => breakdown.aloha[y]), backgroundColor: THEME_COLORS.ALOHA, stack: 'stack1', borderRadius: 2, datalabels: datalabelsConfig },
{ label: 'Other', data: years.map(y => breakdown.other[y]), backgroundColor: THEME_COLORS.EVENT, stack: 'stack1', borderRadius: 2, datalabels: datalabelsConfig }
];

if (selectedVenueInfo) {
datasets.push({
label: '他の場所',
data: years.map(y => {
const played = breakdown.pop[y] + breakdown.rock[y] + breakdown.aloha[y] + breakdown.other[y];
return Math.max(0, breakdown.total[y] - played);
}),
backgroundColor: THEME_COLORS.BG_GRAY_ALPHA,
borderColor: THEME_COLORS.BG_GRAY_ALPHA,
borderWidth: 1,
stack: 'stack1',
datalabels: { display: false }
});
}

chartInstances.venueLiveCount = new Chart(canvas, {
type: 'bar',
data: { labels: years, datasets: datasets },
plugins: [ChartDataLabels],
options: {
...chartCommonOptions,
scales: {
x: { stacked: true, ticks: { font: { size: 10 }, maxRotation: 90, minRotation: 90, autoSkip: false } },
y: { stacked: true, beginAtZero: true, min: 0, ticks: { font: { size: 10 }, stepSize: 5 } }
}
}
});
}

// 新規追加: 場所ごとの開催回数サマリー（ドーナツグラフ）

const VENUE_CAPACITY = {
  '日本武道館': '約14,501人', '横浜アリーナ': '約17,000人', '大阪城ホール': '約16,000人',
  'さいたまスーパーアリーナ': '最大約37,000人', 'クロコくんホール': '約10,000人', '日本ガイシホール': '約10,000人',
  '東京国際フォーラム': 'ホールA 5,012席', 'フェスティバルホール': '2,700席', '神戸国際会館': '2,112席',
  'ロームシアター京都': 'メインホール 2,005席', '仙台サンプラザ': '最大約2,710人', '札幌文化芸術劇場': '2,302席',
  '福岡サンパレス': '2,316席', '上野学園ホール': '約1,861人（立見含む）', '日本特殊陶業市民会館': 'フォレストホール 2,291席',
  'Zepp Haneda': 'スタンディング 2,925人', 'Zepp Nagoya': 'スタンディング 1,864人', 'Zepp Fukuoka': 'スタンディング 1,526人',
  'Zepp Osaka Bayside': 'スタンディング 2,801人', 'Zepp Namba': 'スタンディング 2,513人', 'Zepp DiverCity': 'スタンディング 2,473人',
  'Zepp Sapporo': 'スタンディング 2,009人', 'KT Zepp Yokohama': 'スタンディング 2,146人', 'Zepp Shinjuku': 'スタンディング 1,500人'
};
function venueCapacityText(venueKey) {
  const base = venueKey.replace(/ \([^)]*\)$/, '');
  const st = venueSearchText(base);
  for (const [name, cap] of Object.entries(VENUE_CAPACITY)) {
    if (st.includes(name) || base.includes(name)) return cap;
  }
  return '';
}
function renderVenueFacts() {
  const el = document.getElementById('venue-facts');
  if (!el) return;
  if (!selectedVenueInfo || selectedVenueInfo.type !== 'venue') { el.style.display = 'none'; return; }
  const key = selectedVenueInfo.name;
  const recs = allLiveRecords.filter(rec => {
    const vk = rec.region === 'オンライン' ? 'オンライン' : `${normalizeVenue(rec.venue, rec.date)} (${rec.region})`;
    return vk === key;
  }).sort((a, b) => a.date.localeCompare(b.date));
  if (recs.length === 0) { el.style.display = 'none'; return; }
  const base = key.replace(/ \([^)]*\)$/, '');
  const region = (key.match(/\(([^)]*)\)$/) || [])[1] || '';
  const info = VENUE_ERAS[normalizeVenue(recs[0].venue, recs[0].date)];
  const currentName = info ? info.current : base;
  const tours = [...new Set(recs.map(r => r.tourName))];
  const cap = venueCapacityText(key);
  const mapUrl = 'https://www.google.com/maps/search/' + encodeURIComponent(currentName + ' ' + region);
  const seatUrl = 'https://www.google.com/search?q=' + encodeURIComponent(currentName + ' 座席表 アクセス');
  el.innerHTML = `
    <h3 class="font-bold mb-2 text-gray-700 text-base">📍 この会場のこと</h3>
    <p class="text-sm text-gray-600">aikoの初公演：${recs[0].date}（${recs[0].tourName}）<br>直近：${recs[recs.length - 1].date}（${recs[recs.length - 1].tourName}）<br>登場ツアー：${tours.length}本</p>
    ${cap ? `<p class="text-sm text-gray-600 mt-1">キャパ（目安）：${cap}</p>` : ''}
    <div class="venue-facts-links">
      <a href="${mapUrl}" target="_blank" rel="noopener noreferrer">🗺️ 地図で見る</a>
      <a href="${seatUrl}" target="_blank" rel="noopener noreferrer">💺 座席表・アクセスを調べる</a>
    </div>`;
  el.style.display = 'block';
}

function renderVenueCategorySummary() {
const labelEl = document.getElementById('venue-stats-label');
if (labelEl) labelEl.textContent = selectedVenueInfo ? 'この場所の開催回数' : '全ライブ開催回数';

let targetRecords = allLiveRecords;

if (selectedVenueInfo) {
targetRecords = allLiveRecords.filter(rec => {
if (selectedVenueInfo.type === 'venue') {
const venueKey = rec.region === 'オンライン' ? 'オンライン' : `${normalizeVenue(rec.venue, rec.date)} (${rec.region})`;
return venueKey === selectedVenueInfo.name;
} else if (selectedVenueInfo.type === 'region') {
return rec.region === selectedVenueInfo.name;
}
return false;
});
}

const totalCount = targetRecords.length;
const totalEl = document.getElementById('venue-total-held');
if (totalEl) totalEl.textContent = totalCount;

const counts = { pop: 0, rock: 0, aloha: 0, other: 0 };
targetRecords.forEach(rec => {
const shortName = (rec.shortTourName || '').toLowerCase();
if (shortName.includes('llp')) counts.pop++;
else if (shortName.includes('llr')) counts.rock++;
else if (shortName.includes('lla')) counts.aloha++;
else counts.other++;
});

const countsEl = document.getElementById('venue-category-counts');
if (countsEl) {
countsEl.innerHTML = `
<div class="grid grid-cols-2 gap-x-2 gap-y-1 text-base">
<p class="text-pop truncate">・Pop: ${counts.pop}</p>
<p class="text-aloha truncate">・Aloha: ${counts.aloha}</p>
<p class="text-rock truncate">・Rock: ${counts.rock}</p>
<p class="text-event truncate">・Event: ${counts.other}</p>
</div>
`;
}

const canvas = document.getElementById('venue-category-doughnut');
if (!canvas) return;

if (chartInstances.venueCategory) chartInstances.venueCategory.destroy();

chartInstances.venueCategory = new Chart(canvas, {
type: 'doughnut',
data: {
labels: ['Pop', 'Rock', 'Aloha', 'Other'],
datasets: [{
data: [counts.pop, counts.rock, counts.aloha, counts.other],
backgroundColor: [THEME_COLORS.POP, THEME_COLORS.ROCK, THEME_COLORS.ALOHA, THEME_COLORS.EVENT],
borderWidth: 0
}]
},
options: {
responsive: true,
maintainAspectRatio: false,
cutout: '70%',
plugins: { legend: { display: false }, tooltip: { enabled: false } }
}
});
}

function renderHeatmap(setlist) {
  const container = document.getElementById('heatmap-container');
  if (!container) return;

  const startYear = 1998;
  const endYear = new Date().getFullYear();
  
  // ヒートマップ用のデータ集計 (数だけでなく曲名も保持するように変更)
  const counts = { '表題曲': {}, 'カップリング曲': {}, 'アルバム曲': {} };
  
  setlist.forEach(s => {
    if (!s || s === '__MEDLEY_START__' || s === '__MEDLEY_END__') return;
    const clean = s.replace(/_アンコール(?: #\d+)?/g, '').replace(/#\d+$/g, '').trim();
    const info = songData[clean];
    if (!info || !info.year) return;

    let type = 'その他';
    if (info.type) {
          if (info.type.includes('表題') || info.type.includes('シングル')) type = '表題曲';
          else if (info.type.includes('カップリング') || info.type.includes('C/W') || info.type.includes('B面')) type = 'カップリング曲';
          else if (info.type.includes('アルバム') || info.type.includes('Album')) type = 'アルバム曲';
    }
    
    if (counts[type]) {
        // オブジェクト初期化 { count: 0, songs: [] }
        if (!counts[type][info.year]) counts[type][info.year] = { count: 0, songs: [] };
        counts[type][info.year].count++;
        counts[type][info.year].songs.push(clean);
    }
  });

  // ライブ開催年を取得（未来判定用）
  const liveYear = currentDisplayingRecord && currentDisplayingRecord.year ? parseInt(currentDisplayingRecord.year) : endYear;

  // HTML生成
  let html = '<div class="flex items-end justify-between w-full pt-2 gap-px">';
  
  for (let y = startYear; y <= endYear; y++) {
     const dTitle = counts['表題曲'][y] || { count: 0, songs: [] };
     const dCW = counts['カップリング曲'][y] || { count: 0, songs: [] };
     const dAlbum = counts['アルバム曲'][y] || { count: 0, songs: [] };

     // 濃さの計算
     const getOpacity = (c) => c >= 3 ? 1 : c === 2 ? 0.7 : c === 1 ? 0.4 : 0.05;
     
     const colorTitle = `rgba(255, 105, 180, ${getOpacity(dTitle.count)})`;
     const colorCW    = `rgba(59, 130, 246, ${getOpacity(dCW.count)})`;
     const colorAlbum = `rgba(234, 179, 8, ${getOpacity(dAlbum.count)})`;

     // セルのスタイル
     const cellBase = "w-full h-5 flex items-center justify-center text-[8px] font-bold text-gray-700 leading-none select-none rounded-[1px] overflow-hidden cursor-pointer";
     
     const isFuture = y > liveYear;
     const emptyStyle = isFuture 
        ? "background-color: #CBD5E1; color: transparent; cursor: default;" 
        : "background-color: #F1F5F9; color: transparent; cursor: default;";

     html += `<div class="flex flex-col gap-px flex-1">`;

     // クリック時のアクション生成関数
      const getOnClick = (year, type, data) => {
        if (data.count === 0) return '';
        
        // 1行目: XXXX年 [タイプ]
        let msg = `${year}年 ${type}`;

        // カップリング曲またはアルバム曲の場合、収録元ごとにグループ化
        if (type === 'カップリング曲' || type === 'アルバム曲') {
           const groups = {}; // { 'タイトル': [曲名, 曲名...] }

           data.songs.forEach(song => {
             const info = songData[song];
             let sourceTitle = '';
             
             // シングル/アルバムタイトルを取得
             if (info) {
                if (type === 'カップリング曲') sourceTitle = info.singleTitle;
                else if (type === 'アルバム曲') sourceTitle = info.albumTitle;
             }
             
             // タイトルがない場合は「不明」などにせず空文字扱いでグループ化
             const key = sourceTitle || 'その他';
             if (!groups[key]) groups[key] = [];
             groups[key].push(song);
           });

           // フォーマットに従ってメッセージを作成
           Object.keys(groups).forEach(src => {
              msg += `\\n\\n`;
              // タイトルがある場合は『』で囲んで表示
              if (src !== 'その他') {
                  msg += `『${src}』に収録の\\n`;
              }
              msg += groups[src].map(s => `・${s}`).join('\\n');
           });

        } else {
           // 表題曲などは今まで通り単純リスト
           msg += `\\n` + data.songs.map(s => `・${s}`).join('\\n');
        }

        return `onclick="alert('${msg}')"`;
      };

     // 上段: 表題
     let styleTitle = dTitle.count > 0 ? `background-color:${colorTitle}; color:${dTitle.count >= 3 ? 'white' : 'inherit'}` : emptyStyle;
     html += `<div class="${cellBase}" style="${styleTitle}" ${getOnClick(y, '表題曲', dTitle)}>${dTitle.count > 0 ? dTitle.count : ''}</div>`;
     
     // 中段: カップリング
     let styleCW = dCW.count > 0 ? `background-color:${colorCW}; color:${dCW.count >= 3 ? 'white' : 'inherit'}` : emptyStyle;
     html += `<div class="${cellBase}" style="${styleCW}" ${getOnClick(y, 'カップリング曲', dCW)}>${dCW.count > 0 ? dCW.count : ''}</div>`;
     
     // 下段: アルバム
     let styleAlbum = dAlbum.count > 0 ? `background-color:${colorAlbum}; color:${dAlbum.count >= 3 ? 'white' : 'inherit'}` : emptyStyle;
     html += `<div class="${cellBase}" style="${styleAlbum}" ${getOnClick(y, 'アルバム曲', dAlbum)}>${dAlbum.count > 0 ? dAlbum.count : ''}</div>`;

     // 年ラベル (修正: グラフに合わせてサイズ10px、色を濃く、フォントを標準に変更)
     html += `<div class="w-full h-10 relative mt-1"><div class="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-90 text-[10px] text-gray-500 whitespace-nowrap">${y}</div></div>`;

     html += `</div>`;
  }
  html += '</div>';
  container.innerHTML = html;
}

// -----------------------------------------------------------
// Analysis & Ranking
// -----------------------------------------------------------

function analyzeSongStats(records) {
  songStats = {};
  songStatsNoMedley = {};
  songLastYears = {};
  songLastYearsNoMedley = {};

  if (songData) {
    Object.keys(songData).forEach(songName => {
      if (!songName.includes('[') && !songName.includes(']')) {
        songStats[songName] = 0;
        songStatsNoMedley[songName] = 0;
        songLastYears[songName] = 0;
        songLastYearsNoMedley[songName] = 0;
      }
    });
  }

  records.forEach(rec => {
    let inMedley = false;
    const currentYear = parseInt(rec.year);

    rec.setlist.forEach(s => {
      if (s === '__MEDLEY_START__') { inMedley = true; return; }
      if (s === '__MEDLEY_END__') { inMedley = false; return; }

      const clean = s.replace(/_アンコール/g, '').replace(/#\d+$/g, '').trim();

      if (clean && clean !== 'メドレー' && !clean.includes('[') && !clean.includes(']')) {
        songStats[clean] = (songStats[clean] || 0) + 1;
        if (!songLastYears[clean] || currentYear > songLastYears[clean]) {
          songLastYears[clean] = currentYear;
        }

        if (!inMedley) {
          songStatsNoMedley[clean] = (songStatsNoMedley[clean] || 0) + 1;
          if (!songLastYearsNoMedley[clean] || currentYear > songLastYearsNoMedley[clean]) {
            songLastYearsNoMedley[clean] = currentYear;
          }
        }
      }
    });
  });
}

function analyzePatterns(records) {
  const o = {}, e = {}, l = {};
  const tourOpeningSongs = {}; // 追加: ツアーごとのオープニング曲記録用

  records.forEach(rec => {
    const cleanSetlist = [];
    let inMedley = false;
    
    rec.setlist.forEach(s => {
        if (s === '__MEDLEY_START__') { inMedley = true; return; }
        if (s === '__MEDLEY_END__') { inMedley = false; return; }
        
        if (inMedley) return;

        const clean = s.replace(/_アンコール/g, '').replace(/#\d+$/g, '').trim();
        if (clean && clean !== 'メドレー' && !clean.includes('[') && !clean.includes(']')) {
            cleanSetlist.push(clean);
        }
    });

    if (cleanSetlist.length > 0) {
        // オープニング曲 (ツアーごとに1回のみカウント)
        const opSong = cleanSetlist[0];
        const tourName = rec.tourName;
        
        if (!tourOpeningSongs[tourName]) {
            tourOpeningSongs[tourName] = new Set();
        }
        
        if (!tourOpeningSongs[tourName].has(opSong)) {
            tourOpeningSongs[tourName].add(opSong);
            o[opSong] = (o[opSong] || 0) + 1;
        }

        // 大トリ曲 (従来通り)
        const lastSong = cleanSetlist[cleanSetlist.length - 1];
        l[lastSong] = (l[lastSong] || 0) + 1;
    }

    let inMedleyForEncore = false;
    rec.setlist.forEach(s => {
        if (s === '__MEDLEY_START__') { inMedleyForEncore = true; return; }
        if (s === '__MEDLEY_END__') { inMedleyForEncore = false; return; }
        if (inMedleyForEncore) return;
        
        if (s.includes('_アンコール')) {
            const clean = s.replace(/_アンコール/g, '').replace(/#\d+$/g, '').trim();
            if (clean && clean !== 'メドレー' && !clean.includes('[') && !clean.includes(']')) {
                e[clean] = (e[clean] || 0) + 1;
            }
        }
    });
  });
  patternStats = { openingSongs: o, encoreSongs: e, lastSongs: l };
}

// -----------------------------------------------------------
// Filters & UI List Generation
// -----------------------------------------------------------

function populateFilters(records, skipApply = false) {
  const yearSelect = document.getElementById('year-select');
  const regionSelect = document.getElementById('region-select');
  const years = new Set(), regions = new Set();
  records.forEach(rec => {
    if (rec.year) years.add(rec.year);
    if (rec.region) regions.add(rec.region);
  });

  const createOptions = (select, current, data, suffix) => {
    select.innerHTML = `<option value="">すべての${suffix}</option>`;
    data.forEach(item => {
      select.innerHTML += `<option value="${item}" ${item == current ? 'selected' : ''}>${item}${suffix === '年' ? '年' : ''}</option>`;
    });
  };

  createOptions(yearSelect, yearSelect.value, Array.from(years).sort((a, b) => b - a), '年');
  
  const prefectureOrder = [
    "北海道", "青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県",
    "茨城県", "栃木県", "群馬県", "埼玉県", "千葉県", "東京都", "神奈川県",
    "新潟県", "富山県", "石川県", "福井県", "山梨県", "長野県", "岐阜県",
    "静岡県", "愛知県", "三重県", "滋賀県", "京都府", "大阪府", "兵庫県",
    "奈良県", "和歌山県", "鳥取県", "島根県", "岡山県", "広島県", "山口県",
    "徳島県", "香川県", "愛媛県", "高知県", "福岡県", "佐賀県", "長崎県",
    "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県", "オンライン"
  ];

  createOptions(regionSelect, regionSelect.value, Array.from(regions).sort((a, b) => {
      let ia = prefectureOrder.indexOf(a);
      let ib = prefectureOrder.indexOf(b);
      if (ia === -1) ia = 999;
      if (ib === -1) ib = 999;
      return ia - ib;
  }), '都道府県');
  if (!skipApply) applyFilters();
}


// ★C3: 会場名の時代別表示（当時の名前を主、現名称を小さく添える）
const VENUE_ERAS = {
  '名古屋市民会館 / 日本特殊陶業市民会館 フォレストホール': { base: '名古屋市民会館', current: 'Niterra日本特殊陶業市民会館 フォレストホール', eras: [['2007/07/01', '中京大学文化市民会館'], ['2012/07/01', '日本特殊陶業市民会館 フォレストホール'], ['2023/08/29', 'Niterra日本特殊陶業市民会館 フォレストホール']] },
  '広島厚生年金会館 / 上野学園ホール': { base: '広島厚生年金会館', current: '広島文化学園HBGホール', eras: [['2010/04/01', '広島市文化交流会館'], ['2012/11/01', '広島文化学園HBGホール']] },
  '広島厚生年金会館': { base: '広島厚生年金会館', current: '広島厚生年金会館', eras: [], aliases: ['広島市文化交流会館', '広島文化学園HBGホール'] },
  '広島郵便貯金ホール / 広島県立文化芸術ホール / ALSOKホール / 上野学園ホール': { base: '広島郵便貯金ホール', current: '上野学園ホール', eras: [['2007/07/01', 'ALSOKホール'], ['2012/07/01', '上野学園ホール']], formal: '広島県立文化芸術ホール' },
  '北海道厚生年金会館 / さっぽろ芸術文化の館 ニトリ文化ホール': { base: '北海道厚生年金会館', current: 'ニトリ文化ホール', eras: [['2009/12/01', 'さっぽろ芸術文化の館'], ['2010/04/01', 'ニトリ文化ホール']] },
  '石川厚生年金会館 / 本多の森ホール': { base: '石川厚生年金会館', current: '本多の森北電ホール', eras: [['2009/10/16', '本多の森ホール'], ['2023/07/01', '本多の森北電ホール']] },
  '香川県県民ホール / アルファあなぶきホール / レクザムホール': { base: '香川県県民ホール', current: 'レクザムホール', eras: [['2008/04/01', 'アルファあなぶきホール'], ['2016/04/01', 'レクザムホール']] },
  '名古屋市総合体育館 レインボーホール / 日本ガイシホール / クロコくんホール': { base: '名古屋市総合体育館 レインボーホール', current: 'クロコくんホール', eras: [['2007/04/01', '日本ガイシホール'], ['2026/04/01', 'クロコくんホール']], chain: ['名古屋市総合体育館', 'レインボーホール', '日本ガイシホール', 'クロコくんホール'] },
  '鹿児島市民文化ホール / 宝山ホール': { base: '鹿児島市民文化ホール', current: '川商ホール', eras: [['2020/04/01', '川商ホール']] },
  '鹿児島市民文化ホール': { base: '鹿児島市民文化ホール', current: '鹿児島市民文化ホール', eras: [], aliases: ['川商ホール'] },
  '青森市文化会館 / リンクステーションホール青森': { base: '青森市文化会館', current: 'リンクステーションホール青森', eras: [['2012/04/01', 'リンクステーションホール青森']] },
  '江坂Boomin Hall / ESAKA MUSE': { base: '江坂Boomin Hall', current: 'ESAKA MUSE', eras: [['2004/09/17', 'ESAKA MUSE']] },
  '熊本市民会館 / 市民会館シアーズホーム夢ホール': { base: '熊本市民会館', current: '市民会館シアーズホーム夢ホール', eras: [['2008/07/01', '崇城大学市民ホール'], ['2012/04/01', '市民会館崇城大学ホール'], ['2016/04/01', '市民会館シアーズホーム夢ホール']] },
  '愛媛県県民文化会館 / ひめぎんホール': { base: '愛媛県県民文化会館', current: '愛媛県県民文化会館', eras: [['2008/11/01', 'ひめぎんホール'], ['2019/04/01', '愛媛県県民文化会館']] },
  '渋谷公会堂 / LINE CUBE SHIBUYA': { base: '渋谷公会堂', current: '渋谷公会堂', eras: [], aliases: ['LINE CUBE SHIBUYA'] },
  '富山市芸術文化ホール / オーバード・ホール': { base: '富山市芸術文化ホール', current: 'オーバード・ホール', eras: [] },
  '長野県松本文化会館 / キッセイ文化ホール': { base: '長野県松本文化会館', current: 'キッセイ文化ホール', eras: [['2012/07/01', 'キッセイ文化ホール']] },
  '広島県立文化芸術ホール / ALSOKホール': { base: '広島県立文化芸術ホール', current: '上野学園ホール', eras: [['2007/07/01', 'ALSOKホール'], ['2012/07/01', '上野学園ホール']] },
  '長野県県民文化会館 / ホクト文化ホール': { base: '長野県県民文化会館', current: 'ホクト文化ホール', eras: [['2009/04/01', 'ホクト文化ホール']] },
  '八王子市民会館 / J:COMホール八王子': { base: '八王子市民会館', current: 'J:COMホール八王子', eras: [['2011/08/01', 'J:COMホール八王子']] },
  '鳥取県立県民文化会館 / とりぎん文化会館': { base: '鳥取県立県民文化会館', current: '鳥取県立県民文化会館', eras: [], aliases: ['とりぎん文化会館'] },
  '広島県立総合体育館 / 広島グリーンアリーナ': { base: '広島県立総合体育館', current: '広島グリーンアリーナ', eras: [] },
  'グランディ・21 総合体育館 / セキスイハイムスーパーアリーナ': { base: 'グランディ・21 総合体育館', current: 'セキスイハイムスーパーアリーナ', eras: [['2006/04/01', 'ホットハウススーパーアリーナ'], ['2009/04/01', 'セキスイハイムスーパーアリーナ']] },
  '山梨県立県民文化ホール / コラニー文化ホール': { base: '山梨県立県民文化ホール', current: 'コラニー文化ホール', eras: [['2011/04/01', 'コラニー文化ホール']], aliases: ['YCC県民文化ホール'] },
  '山形県県民会館 / やまぎんホール': { base: '山形県県民会館', current: '山形県県民会館', eras: [], aliases: ['やまぎんホール'] },
  '金沢市観光会館': { base: '金沢市観光会館', current: '金沢市観光会館', eras: [], aliases: ['金沢歌劇座'] },
  '京都会館 第一ホール': { base: '京都会館 第一ホール', current: '京都会館 第一ホール', eras: [] }
};
// ★C3: データ側の表記ゆれ・混在を、表示と集計の前に正規化する
function normalizeVenue(venue, dateStr) {
  if (venue === '広島厚生年金会館 / 上野学園ホール') {
    return (dateStr && dateStr >= '2012/07/25') ? '広島郵便貯金ホール / 広島県立文化芸術ホール / ALSOKホール / 上野学園ホール' : '広島厚生年金会館';
  }
  if (venue === '広島郵便貯金ホール' || venue === '広島県立文化芸術ホール / ALSOKホール' || venue === '広島郵便貯金ホール / 上野学園ホール' || venue === '広島郵便貯金ホール / ALSOKホール / 上野学園ホール') return '広島郵便貯金ホール / 広島県立文化芸術ホール / ALSOKホール / 上野学園ホール';
  if (venue === '広島厚生年金会館 / 広島文化学園HBGホール') return '広島厚生年金会館';
  if (venue === '鹿児島市民文化ホール / 宝山ホール' || venue === '鹿児島市民文化ホール / 川商ホール') return '鹿児島市民文化ホール';
  if (venue === '石川厚生年金会館 / 本多の森ホール / 本多の森北電ホール') return '石川厚生年金会館 / 本多の森ホール';
  if (venue === '名古屋市民会館 / 中京大学文化市民会館 / 日本特殊陶業市民会館 フォレストホール / Niterra日本特殊陶業市民会館 フォレストホール') return '名古屋市民会館 / 日本特殊陶業市民会館 フォレストホール';
  if (venue === '渋谷公会堂') return '渋谷公会堂 / LINE CUBE SHIBUYA';
  if (venue === '鳥取県立県民文化会館') return '鳥取県立県民文化会館 / とりぎん文化会館';
  if (venue === '山形県県民会館') return '山形県県民会館 / やまぎんホール';
  if (venue === '愛媛県県民文化会館') return '愛媛県県民文化会館\u00a0/\u00a0ひめぎんホール';
  return venue.replace('仙台サンプラザ ホール', '仙台サンプラザホール');
}
function venueEraName(venue, dateStr) {
  venue = normalizeVenue(venue, dateStr);
  const info = VENUE_ERAS[venue];
  if (!info) return venue;
  let name = info.base;
  for (const [from, eraName] of info.eras) {
    if (dateStr >= from) name = eraName;
  }
  return name;
}
function venueDisplayHtml(rec) {
  const info = VENUE_ERAS[normalizeVenue(rec.venue, rec.date)];
  const era = venueEraName(rec.venue, rec.date);
  if (!info || era === info.current) return `${era} (${rec.region})`;
  return `${era} <span class="venue-current-name">現・${info.current}</span> (${rec.region})`;
}
function venueChainHtml(rec) {
  const info = VENUE_ERAS[normalizeVenue(rec.venue, rec.date)];
  if (!info) return '';
  const names = info.chain ? [...info.chain] : [info.base];
  if (!info.chain) {
    if (info.formal) names.push(info.formal);
    info.eras.forEach(e => names.push(e[1]));
  }
  const uniq = [...new Set(names)];
  if (uniq.length <= 1) return '';
  return `<p class="text-xs text-gray-500 mt-1">${uniq.join(' / ')}</p>`;
}
function venueSearchText(venue) {
  venue = normalizeVenue(venue, null);
  const info = VENUE_ERAS[venue];
  if (!info) return venue;
  return [venue, info.base, info.current, ...info.eras.map(e => e[1]), ...(info.aliases || [])].join(' ');
}


// ★C1: 年月ジャンプバー
function buildJumpBar(records) {
  const bar = document.getElementById('jump-bar');
  if (!bar) return;
  const years = [...new Set(records.map(r => r.date.slice(0, 4)))];
  years.sort((a, b) => liveSortAsc ? a.localeCompare(b) : b.localeCompare(a));
  bar.innerHTML = years.map(y => `<button class="jump-chip" data-jump-year="${y}">${y}年</button>`).join('');
  bar.querySelectorAll('[data-jump-year]').forEach(btn => {
    btn.addEventListener('click', () => {
      const y = btn.dataset.jumpYear;
      bar.querySelectorAll('.jump-chip').forEach(c => c.classList.toggle('active', c === btn));
      buildMonthChips(records, y);
      scrollToCard(y, null);
    });
  });
  const monthBar = document.getElementById('jump-month-bar');
  if (monthBar) monthBar.innerHTML = '';
}
function buildMonthChips(records, year) {
  const monthBar = document.getElementById('jump-month-bar');
  if (!monthBar) return;
  const months = [...new Set(records.filter(r => r.date.startsWith(year)).map(r => r.date.slice(5, 7)))].sort();
  monthBar.innerHTML = months.map(m => `<button class="jump-chip jump-chip-month" data-jump-month="${m}">${parseInt(m, 10)}月</button>`).join('');
  monthBar.querySelectorAll('[data-jump-month]').forEach(btn => {
    btn.addEventListener('click', () => {
      monthBar.querySelectorAll('.jump-chip').forEach(c => c.classList.toggle('active', c === btn));
      scrollToCard(year, btn.dataset.jumpMonth);
    });
  });
}
function scrollToCard(year, month) {
  const selector = month
    ? `#live-list-container .live-card[data-year="${year}"][data-month="${month}"]`
    : `#live-list-container .live-card[data-year="${year}"]`;
  const card = document.querySelector(selector);
  if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

let songTitleSetCache = null;
function getSongTitleSet() {
  if (songTitleSetCache && songTitleSetCache.size > 0) return songTitleSetCache;
  const set = new Set();
  allLiveRecords.forEach(rec => {
    (rec.setlist || []).forEach(s => {
      if (s === '__MEDLEY_START__' || s === '__MEDLEY_END__') return;
      set.add(s.replace(/_アンコール/g, '').replace(/#\d+$/g, '').trim().toLowerCase());
    });
  });
  songTitleSetCache = set;
  return set;
}


// ===== 第4回: お気に入り・最近見た公演・更新バッジ =====
let favOnly = false;
function loadFavorites() {
  try { return JSON.parse(localStorage.getItem('lldb_favorites_v1')) || { lives: [], songs: [] }; } catch (e) { return { lives: [], songs: [] }; }
}
function saveFavorites(f) { try { localStorage.setItem('lldb_favorites_v1', JSON.stringify(f)); } catch (e) {} }
function favLiveKey(rec) { return rec.date + '|' + rec.venue; }
function isFavLive(rec) { return loadFavorites().lives.includes(favLiveKey(rec)); }
function toggleFavOnly(btn) {
  favOnly = !favOnly;
  if (btn) btn.classList.toggle('active', favOnly);
  applyFilters();
}
function toggleFavLive(date, venue, btn) {
  const f = loadFavorites();
  const k = date + '|' + venue;
  const i = f.lives.indexOf(k);
  if (i >= 0) f.lives.splice(i, 1); else f.lives.push(k);
  saveFavorites(f);
  if (btn) { btn.classList.toggle('fav-on', i < 0); btn.textContent = i < 0 ? '★' : '☆'; }
  if (favOnly) applyFilters();
  const homeEl = document.getElementById('tab-home');
  if (homeEl && homeEl.style.display !== 'none') renderHome();
}
function isFavSong(title) { return loadFavorites().songs.includes(title); }
function toggleFavSong(title, btn) {
  const f = loadFavorites();
  const i = f.songs.indexOf(title);
  if (i >= 0) f.songs.splice(i, 1); else f.songs.push(title);
  saveFavorites(f);
  if (btn) { btn.classList.toggle('fav-on', i < 0); btn.textContent = i < 0 ? '★ お気に入り' : '☆ お気に入り'; }
}
function pushRecentLive(rec) {
  try {
    let arr = JSON.parse(localStorage.getItem('lldb_recent_lives')) || [];
    arr = arr.filter(x => !(x.date === rec.date && x.venue === rec.venue));
    arr.unshift({ date: rec.date, venue: rec.venue });
    localStorage.setItem('lldb_recent_lives', JSON.stringify(arr.slice(0, 10)));
  } catch (e) {}
}
function getRecentLives() {
  try { return JSON.parse(localStorage.getItem('lldb_recent_lives')) || []; } catch (e) { return []; }
}
let newLivesCache = [];
function checkNewLives() {
  try {
    const maxDate = allLiveRecords.reduce((m, r) => r.date > m ? r.date : m, '');
    const seen = JSON.parse(localStorage.getItem('lldb_seen_state') || 'null');
    if (!seen) {
      localStorage.setItem('lldb_seen_state', JSON.stringify({ maxDate, count: allLiveRecords.length }));
      newLivesCache = [];
      return;
    }
    newLivesCache = allLiveRecords.filter(r => r.date > seen.maxDate);
    const badge = document.getElementById('home-badge');
    if (badge) badge.style.display = newLivesCache.length > 0 ? 'block' : 'none';
  } catch (e) {}
}
function markLivesSeen() {
  try {
    const maxDate = allLiveRecords.reduce((m, r) => r.date > m ? r.date : m, '');
    localStorage.setItem('lldb_seen_state', JSON.stringify({ maxDate, count: allLiveRecords.length }));
    const badge = document.getElementById('home-badge');
    if (badge) badge.style.display = 'none';
  } catch (e) {}
}

function applyFilters() {
  const songFilterInput = document.getElementById('song-filter-input');
  let songFilterValue = songFilterInput.value;
  // ★修正: 環境によって文字化けしないよう、全角・半角それぞれ明示的に指定して確実に消去する
  songFilterValue = songFilterValue.replace(' ※楽曲タブから選択', '').replace(' ※楽曲タブから選択', '').replace('※楽曲タブから選択', '').replace('（楽曲タブから選択）', '').replace('(メドレー除外)', '').trim();
  // ★入力が実在する曲名と完全一致したら、その曲だけに絞る（部分一致の誤解防止）
  const songExact = songFilterInput.value.includes('※楽曲タブから選択') || getSongTitleSet().has(songFilterValue.toLowerCase());

  const isMedleyIncluded = document.getElementById('medley-toggle').checked;
  const isAttendedOnly = document.getElementById('attended-filter-toggle').checked; // ←この1行を復活させます

  const filters = {
    search: document.getElementById('search-input').value.toLowerCase(),
    tour: document.getElementById('tour-select').value,
    year: document.getElementById('year-select').value,
    region: document.getElementById('region-select').value,
    song: songFilterValue.toLowerCase(),
  };
  const songHit = (clean) => songExact ? clean === filters.song : clean.includes(filters.song);

  const searchInputVal = document.getElementById('search-input').value.trim();
  const searchLower = searchInputVal.toLowerCase();
  
  const isExactTourMatch = searchInputVal && allLiveRecords.some(r => 
    r.tourName.toLowerCase() === searchLower || 
    (r.shortTourName && r.shortTourName.toString().toLowerCase() === searchLower)
  );

  let filteredRecords = allLiveRecords.filter(rec => {
    if (isAttendedOnly) {
       if (!userUserData.attendedLives || !userUserData.attendedLives[rec.date]) {
           return false;
       }
    }

    const shortName = (rec.shortTourName || '').toLowerCase();
    let tourMatch = true;
    if (filters.tour === 'pop') tourMatch = shortName.includes('llp');
    else if (filters.tour === 'rock') tourMatch = shortName.includes('llr');
    else if (filters.tour === 'aloha') tourMatch = shortName.includes('lla');
    else if (filters.tour === 'other') tourMatch = !/ll(p|r|a)/.test(shortName);

    let songMatch = true;
    if (filters.song) {
        if (isMedleyIncluded) {
            songMatch = rec.setlist.some(s => songHit(s.replace(/_アンコール/g, '').replace(/#\d+$/g, '').trim().toLowerCase()));
        } else {
            let inMedley = false;
            let found = false;
            for (const s of rec.setlist) {
                if (s === '__MEDLEY_START__') { inMedley = true; continue; }
                if (s === '__MEDLEY_END__') { inMedley = false; continue; }
                if (inMedley) continue; 
                const clean = s.replace(/_アンコール/g, '').replace(/#\d+$/g, '').trim().toLowerCase();
                if (songHit(clean)) { found = true; break; }
            }
            songMatch = found;
        }
    }
    
    let searchMatch = true;
    if (filters.search) {
        if (isExactTourMatch) {
            const nameMatch = rec.tourName.toLowerCase() === filters.search;
            const shortNameMatch = rec.shortTourName && rec.shortTourName.toString().toLowerCase() === filters.search;
            searchMatch = nameMatch || shortNameMatch;
        } else {
            const targets = [
                rec.tourName,
                rec.shortTourName || '',
                rec.date,
                rec.venue,
                rec.region
            ].join(' ').toLowerCase();
            searchMatch = targets.includes(filters.search);
        }
    }

    return tourMatch && songMatch && searchMatch &&
      (!filters.year || rec.year == filters.year) &&
      (!filters.region || rec.region == filters.region);
  });

  if (favOnly) { const favSet = new Set(loadFavorites().lives); filteredRecords = filteredRecords.filter(r => favSet.has(favLiveKey(r))); }
  document.getElementById('display-count').textContent = filteredRecords.length;
  document.getElementById('total-count').textContent = allLiveRecords.length;
  
  if (filters.search && filters.search.length > 0) {
    safeTrackEvent('search', { search_term: filters.search, search_category: 'live_search' });
  }

  renderLiveList(filteredRecords);
}

function renderLiveList(records) {
  // ★追加: まだ全体のデータが読み込めていない（初期状態）なら、何もしない
  // （HTMLに書かれた「今日も都合よく生きる...」をそのまま表示させておく）
  if (allLiveRecords.length === 0) {
    return;
  }

  const container = document.getElementById('live-list-container');
  container.innerHTML = ''; // データが取得できてから、初めて中身をリセットする

  // データは読み込み完了しているが、検索結果が0件だった場合
  if (!records.length) {
    container.innerHTML = '<div class="text-center py-8"><p class="text-gray-500 text-sm mb-3">条件に合う公演がなかったよ。<br>絞り込みをゆるめてみてね。</p><button class="action-btn clear-btn" onclick="clearAllFiltersFromEmpty()">絞り込みをすべて解除</button></div>';
    return;
  }

  records.sort((a, b) => liveSortAsc ? new Date(a.date) - new Date(b.date) : new Date(b.date) - new Date(a.date)).forEach(rec => {
    const shortName = (rec.shortTourName || '').toLowerCase();
    let labelType = 'other', labelText = 'Event';
    if (shortName.includes('llp')) { labelType = 'pop'; labelText = 'POP'; }
    else if (shortName.includes('llr')) { labelType = 'rock'; labelText = 'ROCK'; }
    else if (shortName.includes('lla')) { labelType = 'aloha'; labelText = 'ALOHA'; }

    const isAttended = userUserData.attendedLives && userUserData.attendedLives[rec.date];

    const card = document.createElement('div');
    card.className = 'card-base live-card cursor-pointer hover:shadow-md transition bg-white';
    card.dataset.year = rec.date.slice(0, 4);
    card.dataset.month = rec.date.slice(5, 7);
    const favOn = isFavLive(rec);
    card.innerHTML = `
      <button class="fav-star ${favOn ? 'fav-on' : ''}" aria-label="お気に入り" onclick="event.stopPropagation(); toggleFavLive('${rec.date}', '${rec.venue.replace(/'/g, "\\'")}', this)">${favOn ? '★' : '☆'}</button>
      <div class="live-card-label ${labelType}">${labelText}</div>
      <div class="flex items-center gap-2 mt-1">
          <p class="text-gray-500 font-medium text-xs">${rec.date} (${rec.dayOfWeek})</p>
          ${isAttended ? '<span class="attended-badge" style="margin-left:0;"><i data-lucide="check" class="w-3 h-3"></i> 参戦</span>' : ''}
      </div>
      <p class="font-bold mt-1 text-gray-800 text-lg leading-tight">${rec.tourName}</p>
      <p class="text-gray-600 text-sm mt-1">${venueDisplayHtml(rec)}</p>
      <p class="mt-2 font-semibold text-aiko-pink text-sm">セットリスト: ${rec.songCount}曲</p>`;
    card.onclick = () => showLiveDetail(rec);
    container.appendChild(card);
  });
  lucide.createIcons();
  buildJumpBar(records);
}

// -----------------------------------------------------------
// Detailed Views
// -----------------------------------------------------------


// ===== 第4回後半: シェア・比較 =====
function cleanTitleForCompare(s) {
  return s.replace(/_アンコール(?: #\d+)?/g, '').replace(/#\d+$/g, '').trim();
}
function liveSongSet(rec) {
  const set = new Set();
  (rec.setlist || []).forEach(s => {
    if (!s || s.includes('メドレー') || s === 'アンコール' || s.includes('MC')) return;
    const c = cleanTitleForCompare(s);
    if (c) set.add(c);
  });
  return set;
}
function isTourOngoing(rec) {
  const today = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }));
  const todayStr = `${today.getFullYear()}/${String(today.getMonth() + 1).padStart(2, '0')}/${String(today.getDate()).padStart(2, '0')}`;
  return allLiveRecords.some(r => r.shortTourName === rec.shortTourName && r.date > todayStr);
}
function buildShareText(rec, includeSetlist) {
  let text = `${rec.date} ${rec.tourName}（${venueEraName(rec.venue, rec.date)}）\nLLDBで公演の記録を見たよ！ #aiko #LLDB`;
  if (includeSetlist) {
    const songs = [...liveSongSet(rec)];
    text += '\n\n🎵 セットリスト\n' + songs.join(' / ');
  }
  return text;
}
function openShareModal() {
  const rec = currentDisplayingRecord;
  if (!rec) return;
  const ongoing = isTourOngoing(rec);
  let m = document.getElementById('share-modal');
  if (!m) {
    m = document.createElement('div');
    m.id = 'share-modal';
    m.className = 'modal-overlay';
    m.style.display = 'none';
    document.body.appendChild(m);
  }
  const link = `https://nokidochibi.github.io/LLDB/#/live/${rec.date.replace(/-/g, '/')}/${encodeURIComponent(rec.venue)}`;
  m.innerHTML = `<div class="modal-content" style="max-width:480px;">
    <button class="modal-close-btn" onclick="document.getElementById('share-modal').style.display='none'">×</button>
    <h3 class="font-bold text-lg mb-2">この公演をシェア</h3>
    ${ongoing ? '<p class="share-note">このツアーはまだ続いているので、セトリは伏せてシェアするよ（ネタバレ配慮）。</p>' : '<label class="share-check"><input type="checkbox" id="share-include-setlist" onchange="updateSharePreview()"> セトリも含める</label>'}
    <textarea id="share-text" class="share-textarea" rows="6"></textarea>
    <div class="share-btns">
      <button class="share-btn-x" onclick="shareToX()">Xでシェア</button>
      <button class="share-btn-copy" onclick="copyShareText()">コピー</button>
      ${navigator.share ? '<button class="share-btn-copy" onclick="shareNative()">共有…</button>' : ''}
    </div>
  </div>`;
  m.dataset.link = link;
  updateSharePreview();
  m.style.display = 'flex';
}
function updateSharePreview() {
  const rec = currentDisplayingRecord;
  const cb = document.getElementById('share-include-setlist');
  const include = cb ? cb.checked : false;
  const m = document.getElementById('share-modal');
  document.getElementById('share-text').value = buildShareText(rec, include) + '\n' + m.dataset.link;
}
function shareToX() {
  const text = document.getElementById('share-text').value;
  window.open('https://twitter.com/intent/tweet?text=' + encodeURIComponent(text), '_blank');
}
function copyShareText() {
  const text = document.getElementById('share-text').value;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => showLiveToast('シェア文をコピーしたよ'));
  }
}
function shareNative() {
  const text = document.getElementById('share-text').value;
  navigator.share({ text }).catch(() => {});
}
function openComparePicker() {
  const rec = currentDisplayingRecord;
  if (!rec) return;
  let m = document.getElementById('compare-modal');
  if (!m) {
    m = document.createElement('div');
    m.id = 'compare-modal';
    m.className = 'modal-overlay';
    m.style.display = 'none';
    document.body.appendChild(m);
  }
  m.innerHTML = `<div class="modal-content" style="max-width:560px; max-height:85vh; overflow-y:auto;">
    <button class="modal-close-btn" onclick="document.getElementById('compare-modal').style.display='none'">×</button>
    <h3 class="font-bold text-lg mb-1">セトリを比べる</h3>
    <p class="text-sm text-gray-500 mb-2">${rec.date} ${rec.tourName} と比べる公演を選んでね</p>
    <input type="text" id="compare-search" class="compare-search" placeholder="日付・ツアー名・会場で検索" oninput="renderCompareList(this.value)">
    <div id="compare-list"></div>
    <div id="compare-result"></div>
  </div>`;
  m.style.display = 'flex';
  renderCompareList('');
}
function renderCompareList(q) {
  const el = document.getElementById('compare-list');
  const rec = currentDisplayingRecord;
  const qq = (q || '').trim();
  const list = [...allLiveRecords].sort((a, b) => b.date.localeCompare(a.date))
    .filter(r => !(r.date === rec.date && r.venue === rec.venue))
    .filter(r => !qq || r.date.includes(qq) || r.tourName.includes(qq) || r.venue.includes(qq))
    .slice(0, 20);
  el.innerHTML = list.map(r => `<button class="compare-item" onclick="runCompare('${r.date}', '${r.venue.replace(/'/g, "\\'")}', this)">${r.date} ${r.tourName}<br><small>${venueEraName(r.venue, r.date)}</small></button>`).join('') || '<p class="text-sm text-gray-500">見つからなかったよ</p>';
}
function runCompare(date, venue, btn) {
  const a = currentDisplayingRecord;
  const b = allLiveRecords.find(r => r.date === date && r.venue === venue);
  if (!a || !b) return;
  // ★修正(2026-12-14): 選んだ公演に印を付け、結果へスクロールして反応を見えるようにする
  document.querySelectorAll('.compare-item.selected').forEach(el => el.classList.remove('selected'));
  if (btn) btn.classList.add('selected');
  const setA = liveSongSet(a), setB = liveSongSet(b);
  const common = [...setA].filter(x => setB.has(x));
  const onlyA = [...setA].filter(x => !setB.has(x));
  const onlyB = [...setB].filter(x => !setA.has(x));
  const resultEl = document.getElementById('compare-result');
  resultEl.innerHTML = `
    <div class="compare-result-box">
      <p class="font-bold">共通 ${common.length}曲</p>
      <p class="text-sm">${common.join(' / ') || 'なし'}</p>
      <p class="font-bold mt-2">${a.date} だけ ${onlyA.length}曲</p>
      <p class="text-sm">${onlyA.join(' / ') || 'なし'}</p>
      <p class="font-bold mt-2">${b.date} だけ ${onlyB.length}曲</p>
      <p class="text-sm">${onlyB.join(' / ') || 'なし'}</p>
    </div>`;
  resultEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function shareRecordsImage() {
  const attended = allLiveRecords.filter(r => userUserData.attendedLives && userUserData.attendedLives[r.date]);
  if (attended.length === 0) { showLiveToast('参戦記録がまだないよ'); return; }
  const songCount = {};
  attended.forEach(r => liveSongSet(r).forEach(t => { songCount[t] = (songCount[t] || 0) + 1; }));
  const topSongs = Object.entries(songCount).sort((x, y) => y[1] - x[1]).slice(0, 3);
  const venueCount = {};
  attended.forEach(r => { const v = venueEraName(r.venue, r.date); venueCount[v] = (venueCount[v] || 0) + 1; });
  const topVenue = Object.entries(venueCount).sort((x, y) => y[1] - x[1])[0];
  const sorted = [...attended].sort((x, y) => x.date.localeCompare(y.date));
  const canvas = document.createElement('canvas');
  canvas.width = 1200; canvas.height = 630;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#E63946'; ctx.fillRect(0, 0, 1200, 630);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 54px sans-serif';
  ctx.fillText('🌸 わたしのaiko参戦記録', 60, 100);
  ctx.font = 'bold 120px sans-serif';
  ctx.fillText(attended.length + '公演', 60, 250);
  ctx.font = '32px sans-serif';
  ctx.fillText(`はじめて：${sorted[0].date} ${sorted[0].tourName}`, 60, 330);
  ctx.fillText(`直近：${sorted[sorted.length - 1].date} ${sorted[sorted.length - 1].tourName}`, 60, 385);
  if (topVenue) ctx.fillText(`いちばん行った会場：${topVenue[0]}（${topVenue[1]}回）`, 60, 440);
  ctx.font = 'bold 32px sans-serif';
  ctx.fillText('よく聴いた曲', 60, 510);
  ctx.font = '30px sans-serif';
  topSongs.forEach(([t, c], i) => ctx.fillText(`${i + 1}. ${t}（${c}回）`, 60, 555 + i * 40 - (topSongs.length > 2 ? 30 : 0)));
  ctx.font = '24px sans-serif';
  ctx.fillText('Love Like DataBase で記録中 #aiko #LLDB', 60, 610);
  canvas.toBlob(blob => {
    const file = new File([blob], 'lldb-records.png', { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], text: `aikoのライブに${attended.length}回参戦したよ！ #aiko #LLDB` }).catch(() => {});
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'lldb-records.png';
      a.click();
      showLiveToast('画像を保存したよ');
    }
  }, 'image/png');
}

function showLiveDetail(rec) {
  // 修正：データがなくても中断せず、そのまま進む（読み込み完了後に自動更新されるため）
  
  safeTrackEvent('select_content', { content_type: 'live_detail', item_id: rec.date, item_name: rec.tourName });

  lastScrollPosition = document.getElementById('app').scrollTop;
  pushRecentLive(rec);

  document.body.classList.add('detail-view');
  currentDisplayingRecord = rec;

  // ★C5b: 一覧の上にシートとして重ねる（一覧は隠さない）
  document.body.classList.add('sheet-open');
  let sheetBackdrop = document.getElementById('sheet-backdrop');
  if (!sheetBackdrop) {
    sheetBackdrop = document.createElement('div');
    sheetBackdrop.id = 'sheet-backdrop';
    sheetBackdrop.onclick = hideDetailView;
    document.body.appendChild(sheetBackdrop);
  }
  notifyRoute(`#/live/${rec.date}/${encodeURIComponent(rec.venue)}`);

  let backBtn = document.getElementById('back-button-fixed');
  if (!backBtn) {
    backBtn = document.createElement('div');
    backBtn.id = 'back-button-fixed';
    backBtn.className = 'back-button-circle';
    backBtn.setAttribute('aria-label', '公演一覧へ戻る');
    backBtn.setAttribute('role', 'button');
    backBtn.innerHTML = '<i data-lucide="arrow-left"></i>';
    document.body.appendChild(backBtn);
    backBtn.onclick = hideDetailView;
  }
  backBtn.style.display = 'none';

  const detailContainer = document.getElementById('live-detail');
  if (detailContainer.parentNode !== document.body) document.body.appendChild(detailContainer);
  detailContainer.classList.add('detail-sheet');
  detailContainer.style.display = 'block';
  detailContainer.scrollTop = 0;
  detailContainer.style.transform = '';

  const userData = (userUserData.attendedLives && userUserData.attendedLives[rec.date]) || null;
  const isAttended = !!userData;
  const memo = userData ? userData.memo : '';

  const linkify = (text) => {
      if(!text) return '';
      const urlRegex = /(https?:\/\/[^\s]+)/g;
      return text.replace(urlRegex, '<a href="$1" target="_blank" rel="noopener noreferrer" class="text-blue-500 underline break-all">$1</a>');
  };

  let memoHtml = '';
  if (isAttended) {
      if (memo) {
          memoHtml = `
            <div class="user-memo-area has-content clickable-item" onclick="openMemoModal()">
                <div class="memo-edit-btn"><i data-lucide="edit-3" class="w-3 h-3 inline"></i> 編集</div>
                <div class="memo-content">${linkify(memo)}</div>
            </div>`;
      } else {
          memoHtml = `
            <div class="user-memo-area clickable-item" onclick="openMemoModal()">
                <div class="memo-placeholder" style="pointer-events:none;">
                    <i data-lucide="edit-3" class="w-4 h-4 inline mb-1"></i><br>
                    タップしてメモやリンクを記録
                </div>
            </div>`;
      }
  }

  const toggleText = isAttended 
      ? '参戦しました！<br><span class="text-[10px] font-normal text-gray-400">【注意】オフにするとメモが消えるよ。</span>' 
      : '参戦記録をつける';

  const attendanceHtml = `
    <div class="attendance-toggle-container">
        <div class="attendance-toggle-label">
            <i data-lucide="${isAttended ? 'check-circle-2' : 'circle'}" class="w-5 h-5 ${isAttended ? 'text-green-600' : 'text-gray-300'}"></i>
            <span class="leading-tight">${toggleText}</span>
        </div>
        <div class="relative inline-block align-middle select-none">
            <input type="checkbox" id="detail-attendance-toggle" class="toggle-checkbox" ${isAttended ? 'checked' : ''} onchange="toggleAttendance(this.checked)"/>
            <label for="detail-attendance-toggle" class="toggle-label"></label>
        </div>
    </div>
    ${memoHtml}
  `;

  const minYear = 1998;
  const maxYear = new Date().getFullYear();

  function normalizeType(rawType) {
    if (!rawType) return 'その他';
    if (rawType.includes('表題') || rawType.includes('シングル')) return '表題曲';
    if (rawType.includes('カップリング') || rawType.includes('C/W') || rawType.includes('B面')) return 'カップリング曲';
    if (rawType.includes('アルバム') || rawType.includes('Album')) return 'アルバム曲';
    return 'その他';
  }

  function createTimelineHtml(songName) {
    const songInfo = songData[songName];
    if (!songInfo || !songInfo.year) return '';
    const songYear = songInfo.year;
    
    // 位置計算
    let percent = ((songYear - minYear) / (maxYear - minYear)) * 100;
    percent = Math.max(0, Math.min(100, percent));

    // タイプ判定と行の決定
    const type = normalizeType(songInfo.type);
    let row = 3; 
    let dotColor = '#D1D5DB';

    // 修正: 色を成分分布図の「1回演奏(濃度0.4)」と同じ薄さに変更
    if (type === '表題曲') {
      row = 0;
      dotColor = 'rgba(255, 105, 180, 0.4)';
    } else if (type === 'カップリング曲') {
      row = 1;
      dotColor = 'rgba(59, 130, 246, 0.4)';
    } else if (type === 'アルバム曲') {
      row = 2;
      dotColor = 'rgba(234, 179, 8, 0.4)';
    }

    if (row === 3) return ''; 

    // スタイル定義
    // 修正: 高さは24pxのまま維持
    const containerStyle = 'position:relative; width:100%; height:24px; display:flex; flex-direction:column; justify-content:space-between; margin-top:0px; cursor:pointer;'; 
    // 修正: ライン7px
    const lineStyle = 'width:100%; height:7px; background-color:#F1F5F9; border-radius:1px;';
    
    // 修正: マーカー位置 (row * 8.5px)
    const topPos = row * 8.5; 
    // 修正: マーカー高さ7px
    const markerStyle = `position:absolute; left:${percent}%; top:${topPos}px; width:6px; height:7px; background-color:${dotColor}; border-radius:1px; z-index:2;`;

    // 吹き出し（ツールチップ）のスタイル
    const tooltipStyle = 'position:absolute; bottom:100%; left:50%; transform:translateX(-50%); margin-bottom:4px; padding:2px 6px; background:rgba(0,0,0,0.8); color:#fff; font-size:var(--fs-micro); border-radius:3px; white-space:nowrap; display:none; z-index:10; pointer-events:none;';

    // クリックで吹き出し表示をトグルする
    return `
      <div class="timeline-container" style="height:auto; padding:0; background:transparent;" onclick="const t=this.querySelector('.tooltip'); t.style.display = (t.style.display==='none') ? 'block' : 'none'; event.stopPropagation();">
        <div style="${containerStyle}">
          <div style="${lineStyle}"></div>
          <div style="${lineStyle}"></div>
          <div style="${lineStyle}"></div>
          <div style="${markerStyle}">
             <div class="tooltip" style="${tooltipStyle}">${songYear}</div>
          </div>
        </div>
      </div>`;
  }

  let setlistHtml = '', songNum = 1, inMedley = false, medleyNum = 1, encoreNum = 0;
  let typeCounts = { '表題曲': 0, 'カップリング曲': 0, 'アルバム曲': 0, 'その他': 0 };
  
  rec.setlist.forEach((s, idx) => {
    if (!s || !s.trim()) return;
    if (s === '__MEDLEY_END__') { inMedley = false; return; }
    if (s === '__MEDLEY_START__') {
      const nextSongIsEncore = idx + 1 < rec.setlist.length && rec.setlist[idx + 1].includes('_アンコール');
      if (nextSongIsEncore) {
        let currentEncore = rec.setlist[idx+1].includes('#3') ? 3 : rec.setlist[idx+1].includes('#2') ? 2 : 1;
        if (currentEncore > encoreNum) {
          encoreNum = currentEncore;
          setlistHtml += `<div class="setlist-encore-header">アンコール ${'👏'.repeat(encoreNum)}</div>`;
        }
      }
      inMedley = true;
      setlistHtml += `<div class="setlist-item setlist-medley-title${nextSongIsEncore ? ' setlist-encore' : ''}" style="justify-content: flex-start;"><div class="setlist-left-content"><span class="setlist-item-number">${songNum++}.</span><span class="setlist-item-title">メドレー</span></div></div>`;
      medleyNum = 1;
      return;
    }

    const cleanSong = s.replace(/_アンコール(?: #\d+)?/g, '').trim();
    const songInfo = songData[cleanSong];
    if (songInfo) {
      const normalizedType = normalizeType(songInfo.type);
      if (typeCounts[normalizedType] !== undefined) typeCounts[normalizedType]++;
      else typeCounts['その他']++;
    }

    let currentEncore = s.includes('_アンコール') ? (s.includes('#3') ? 3 : s.includes('#2') ? 2 : 1) : 0;
    if (currentEncore > encoreNum && !inMedley) {
      encoreNum = currentEncore;
      setlistHtml += `<div class="setlist-encore-header">アンコール ${'👏'.repeat(encoreNum)}</div>`;
    }

    const timeline = createTimelineHtml(cleanSong);

    // --- ジャケット画像エリア生成 (Start) ---
    let jacketsHtml = '';
    if (songInfo) {
      // 共通スタイル (長押し・選択・ドラッグを無効化するスタイルを追加)
      const imgStyle = 'width:24px; height:24px; border-radius:3px; object-fit:cover; display:block; box-shadow: 0 1px 2px rgba(0,0,0,0.1); background-color:#f1f5f9; pointer-events: none; -webkit-touch-callout: none; user-select: none; -webkit-user-drag: none;';
      const spacerStyle = 'width:24px; height:24px; display:block;';

      // シングル画像 (青位置)
      const sImg = songInfo.imgS ? `<img src="${songInfo.imgS}" style="${imgStyle}" loading="lazy" alt="S" referrerpolicy="no-referrer" onerror="jacketRetryThumb(this)">` : `<span style="${spacerStyle}"></span>`;
      
      // アルバム画像 (赤位置)
      const aImg = songInfo.imgA ? `<img src="${songInfo.imgA}" style="${imgStyle}" loading="lazy" alt="A" referrerpolicy="no-referrer" onerror="jacketRetryThumb(this)">` : `<span style="${spacerStyle}"></span>`;

      // 横並びコンテナ (余計なマージンを削除)
      jacketsHtml = `<div style="display:flex; gap:4px; margin-right:8px; flex-shrink:0;">${sImg}${aImg}</div>`;
    } else {
      // songInfoがない場合のスペース確保
      jacketsHtml = `<div style="display:flex; gap:4px; margin-right:8px; flex-shrink:0;"><span style="width:24px;"></span><span style="width:24px;"></span></div>`;
    }
    // --- ジャケット画像エリア生成 (End) ---

    // ★追加: 再生ボタンのHTML生成
    let playBtnHtml = '';
    // songInfoにpreviewUrlが存在し、かつ "NOT_FOUND" ではない場合のみボタンを表示
    if (songInfo && songInfo.previewUrl && songInfo.previewUrl !== 'NOT_FOUND') {
        playBtnHtml = `
          <div class="cursor-pointer shrink-0 mr-1 flex items-center justify-center tap-trigger" style="width:24px; height:24px;" onclick="togglePlay(this, '${songInfo.previewUrl}')">
            <i data-lucide="play-circle" class="w-5 h-5 text-aiko-red play-icon transition-transform active:scale-90"></i>
          </div>`;
    } else {
        playBtnHtml = `<div class="shrink-0 mr-1" style="width:24px; height:24px;"></div>`; // URLがない曲の余白
    }

    // ★修正: 幅を58%に変更し、${playBtnHtml} を ${jacketsHtml} の直前に挿入
    setlistHtml += `<div class="setlist-item${inMedley ? ' setlist-medley' : ''}${currentEncore > 0 ? ' setlist-encore' : ''}"><div class="setlist-left-content" style="width: 58%;"><span class="setlist-item-number">${inMedley ? `(${medleyNum++})` : `${songNum++}.`}</span><span class="setlist-item-title cursor-pointer hover:text-aiko-red transition-colors active:scale-95 inline-block font-bold decoration-dashed decoration-gray-300 underline-offset-4" style="text-decoration-line: underline;" onclick="openSongDetailModal('${cleanSong.replace(/'/g, "\\'")}')">${cleanSong}</span></div>${playBtnHtml}${jacketsHtml}${timeline}</div>`;
  });

  // 凡例(legendHtml)は削除しました。

  const summaryHtml = `
    <div class="mt-8 mb-4">
      <div class="card-base bg-white p-4 border border-gray-100 shadow-sm">
        <h3 class="font-bold text-gray-700 text-sm mb-2 flex items-center gap-2">📊 曲の内訳</h3>
        <!-- 修正: mb-3 を mb-1 に変更して、下のグラフとの余白を狭くしました -->
        <div class="flex flex-wrap gap-x-3 gap-y-1 text-sm font-bold mb-1">
          <span class="text-aiko-pink">● 表題曲: ${typeCounts['表題曲']}</span>
          <span class="text-blue-500">● カップリング曲: ${typeCounts['カップリング曲']}</span>
          <span class="text-yellow-500">● アルバム曲: ${typeCounts['アルバム曲']}</span>
        </div>
        <div id="heatmap-container" class="w-full overflow-hidden pb-2"></div>
      </div>
    </div>`;

  // 修正: 右側に表示していた凡例変数を削除してスッキリさせました
  const setlistHeaderHtml = `<div class="flex justify-between items-end mt-8 mb-2"><h3 class="font-bold text-gray-700 text-lg cursor-pointer flex items-center gap-2" onclick="copySetlist()">🎵 セットリスト</h3></div><p class="setlist-legend">左の線：<span class="legend-medley">黄色＝メドレー</span>、<span class="legend-encore">赤＝アンコール</span>。右のバーは曲の発売年（左が古く、右が新しい）で、タップすると年が分かるよ。バーの色は曲の種類（ピンク＝表題曲、青＝カップリング曲、黄＝アルバム曲）。</p>`;

  // 修正：セトリデータがない場合、読み込み完了前なら「読み込み中(植物)」を表示、完了後なら「情報提供のお願い(左寄せ)」を表示
  const setlistSection = setlistHtml.trim() 
    ? `${summaryHtml}${setlistHeaderHtml}<div class="card-base shadow-none border border-gray-100 pb-2 bg-white">${setlistHtml}</div>` 
    : (!isFullDataLoaded ? 
        `<div class="py-10 text-center"><div id="loading-emoji" class="text-2xl mb-2">🌱</div><p class="text-gray-400 text-sm">セットリスト読み込み中...</p></div>` 
        : `<h3 class="font-bold mb-3 text-gray-700 text-lg">🎵 セットリスト</h3>
<div class="card-base text-gray-500 text-sm leading-relaxed bg-white text-left">
  この日のセットリストがわかる方は <span class="text-blue-500 underline cursor-pointer font-bold" onclick="if(confirm('セットリスト投稿フォームに移動しますか？')){ window.open('https://nokidochibi.github.io/LLDB_SetoriForm/', '_blank'); }">こちら</span> から教えてください。<br>
  セットリストは順次更新予定です。
</div>`);

  // ★修正: 終演後ツイートの表示用HTML生成
  let tweetHtml = '';
  if (rec.afterLiveTweet) {
      // 埋め込み用は twitter.com に統一（widgets.jsの互換性のため）
      let embedUrl = rec.afterLiveTweet.replace('x.com', 'twitter.com');
      // リンク用は元のURLを使用（リダイレクトを避けてアプリ起動率を高める）
      let linkUrl = rec.afterLiveTweet;

      tweetHtml = `
        <div class="mt-10 pt-8 border-t border-dashed border-gray-200">
           <h3 class="font-bold text-gray-700 text-lg mb-4 flex items-center gap-2 justify-start">
             <svg viewBox="0 0 24 24" class="w-5 h-5" fill="currentColor" style="color: #334155;">
               <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"></path>
             </svg>
             <span style="color: #334155;">After Live</span>
           </h3>

           <div id="afterlive-tweet" class="relative w-full flex justify-center" style="min-height: 200px;">
             <p class="text-sm text-gray-400 self-center">ツイートを読み込み中…</p>
           </div>
        </div>`;
  }

  // --- 年齢計算ロジック (Start) ---
  const eventDate = new Date(rec.date);
  let aikoAge = eventDate.getFullYear() - AIKO_BIRTH.getFullYear();
  if (eventDate.getMonth() < AIKO_BIRTH.getMonth() || (eventDate.getMonth() === AIKO_BIRTH.getMonth() && eventDate.getDate() < AIKO_BIRTH.getDate())) {
    aikoAge--;
  }

  let userAgeInfo = '';
  // ユーザーの生年月日設定がある場合のみ計算
  // ※index.htmlのUserDataManagerの構造に合わせて profile.birthday を参照
  const userBirthday = userUserData.profile && userUserData.profile.birthday;
  
  if (userBirthday) {
    const userBirth = new Date(userBirthday);
    if (!isNaN(userBirth.getTime())) {
      let userAge = eventDate.getFullYear() - userBirth.getFullYear();
      if (eventDate.getMonth() < userBirth.getMonth() || (eventDate.getMonth() === userBirth.getMonth() && eventDate.getDate() < userBirth.getDate())) {
        userAge--;
      }
      
      // 生まれる前かどうかで分岐
      if (userAge >= 0) {
         userAgeInfo = ` <span class="text-gray-300">/</span> <span class="text-[10px]">あなた</span> ${userAge}歳`;
      } else {
         userAgeInfo = ` <span class="text-gray-300">/</span> <span class="text-[10px] text-gray-300">誕生前</span>`;
      }
    }
  }
  // --- 年齢計算ロジック (End) ---

  detailContainer.innerHTML = `
    <div class="sheet-grab"></div>
    <div class="sheet-header" id="sheet-header">
      <div class="sheet-header-row">
        <button class="sheet-close-btn" onclick="hideDetailView()" aria-label="公演一覧へ戻る"><i data-lucide="x" class="w-4 h-4"></i> 公演一覧へ</button>
        <button class="sheet-fav-btn ${isFavLive(rec) ? 'fav-on' : ''}" onclick="toggleFavLive('${rec.date}', '${rec.venue.replace(/'/g, "\\'")}', this)" aria-label="お気に入り">${isFavLive(rec) ? '★' : '☆'}</button>
      </div>
      <div class="sheet-header-row sheet-header-actions">
        <button class="sheet-copy-btn" onclick="openShareModal()">シェア</button>
        <button class="sheet-copy-btn" onclick="openComparePicker()">比べる</button>
        <button class="sheet-copy-btn" onclick="copyLiveLink()"><i data-lucide="link-2" class="w-4 h-4"></i> リンクをコピー</button>
      </div>
    </div>
    <div id="detail-header-area" class="pt-3 cursor-pointer">
      <h2 class="font-extrabold mb-2 text-aiko-pink text-2xl leading-tight">${rec.tourName}</h2>
    </div>
    <div class="card-base mb-6 bg-white">
      <p class="text-gray-500 text-xs font-semibold mb-1">開催日</p>
      <div class="flex items-baseline gap-2">
        <p class="font-bold text-lg text-gray-800">${rec.date} (${rec.dayOfWeek})</p>
        <span class="text-xs text-gray-500 font-medium">aiko ${aikoAge}歳${userAgeInfo}</span>
      </div>
      <div class="border-t my-3 border-gray-100"></div>
      <p class="text-gray-500 text-xs font-semibold mb-1">会場</p><p class="font-bold text-lg text-gray-800"><button class="venue-link" onclick="goVenueFromDetail()">${venueDisplayHtml(rec)} <i data-lucide="chevron-right" class="w-4 h-4 inline-block align-[-2px]"></i></button></p>${venueChainHtml(rec)}
    </div>
    ${attendanceHtml}
    
    ${setlistSection}
    ${tweetHtml}
    <p class="text-center text-gray-400 mt-8 text-xs phrase-break">※注:今まさにあなたが見ているセトリ <span style="white-space:nowrap">間違いじゃないとは言い切れない🌸</span></p>`;

  document.getElementById('detail-header-area').onclick = hideDetailView;
  lucide.createIcons(); 

  // ★追加: 読み込み中アニメーション（🌱→🌿→🌳）の開始
  if (!isFullDataLoaded) {
      if (loadingEmojiInterval) clearInterval(loadingEmojiInterval);
      const emojis = ['🌱', '🌿', '🌳'];
      let idx = 0;
      const el = document.getElementById('loading-emoji');
      if(el) {
          loadingEmojiInterval = setInterval(() => {
              idx = (idx + 1) % emojis.length;
              const target = document.getElementById('loading-emoji');
              if(target) target.textContent = emojis[idx];
              else clearInterval(loadingEmojiInterval);
          }, 1000);
      }
  }

  // ★修正(2026-12-14): 埋め込みが生成されず空白になる問題への対応。
  // createTweetで明示的に生成し、失敗・時間切れの場合はXへのリンクカードを表示する
  if (rec.afterLiveTweet) {
      const tweetId = (rec.afterLiveTweet.match(/status\/(\d+)/) || [])[1];
      const container = document.getElementById('afterlive-tweet');
      const showTweetFallback = () => {
          if (!container || container.querySelector('iframe')) return;
          container.innerHTML = `<a href="${rec.afterLiveTweet}" target="_blank" rel="noopener noreferrer" class="flex items-center gap-3 border border-gray-200 rounded-2xl px-5 py-4 bg-white shadow-sm" style="text-decoration:none;">
              <svg viewBox="0 0 24 24" class="w-6 h-6" fill="currentColor" style="color:#334155; flex-shrink:0;"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"></path></svg>
              <span class="text-left"><span class="block font-bold text-gray-800 text-sm">aikoの終演後ポスト</span><span class="block text-xs text-gray-500 mt-0.5">タップしてXで見る</span></span>
            </a>`;
      };
      const renderTweet = () => {
          if (!container || !tweetId || !window.twttr || !window.twttr.widgets) { showTweetFallback(); return; }
          container.innerHTML = '';
          window.twttr.widgets.createTweet(tweetId, container, { lang: 'ja', theme: 'light', align: 'center' })
            .then(el => {
                if (!el) { showTweetFallback(); return; }
                const overlay = document.createElement('a');
                overlay.href = rec.afterLiveTweet;
                overlay.target = '_blank';
                overlay.rel = 'noopener noreferrer';
                overlay.className = 'absolute inset-0 z-20 w-full h-full cursor-pointer';
                overlay.style.background = 'transparent';
                container.appendChild(overlay);
            })
            .catch(showTweetFallback);
      };
      if (window.twttr && window.twttr.widgets) {
          renderTweet();
      } else {
          let script = document.getElementById('twitter-wjs');
          if (!script) {
              script = document.createElement('script');
              script.id = 'twitter-wjs';
              script.src = "https://platform.twitter.com/widgets.js";
              script.charset = "utf-8";
              script.async = true;
              document.body.appendChild(script);
          }
          script.addEventListener('load', renderTweet);
          script.addEventListener('error', showTweetFallback);
          setTimeout(showTweetFallback, 8000);
      }
  }

  setTimeout(() => renderHeatmap(rec.setlist), 0);
}

function hideDetailView() {
  // ★追加: 画面を閉じる時にアニメーション停止
  if (loadingEmojiInterval) {
      clearInterval(loadingEmojiInterval);
      loadingEmojiInterval = null;
  }

  document.body.classList.remove('detail-view');
  document.body.classList.remove('sheet-open');
  const detailEl = document.getElementById('live-detail');
  detailEl.style.display = 'none';
  detailEl.style.transform = '';
  const backBtnEl = document.getElementById('back-button-fixed');
  if (backBtnEl) backBtnEl.style.display = 'none';

  // 一覧はシートの下に残っているので、スクロール位置を保ったまま再描画だけする
  const appEl = document.getElementById('app');
  const st = lastScrollPosition || 0;
  applyFilters();
  appEl.scrollTop = st;
  requestAnimationFrame(() => { appEl.scrollTop = st; });
  setTimeout(() => { appEl.scrollTop = st; }, 80);

  const currentTab = document.querySelector('.tab-item.active').dataset.tab;
  notifyRoute('#/tab/' + currentTab);

  currentDisplayingRecord = null;
}

// ★B3: 詳細から場所タブの該当会場へ
function goVenueFromDetail() {
  if (!currentDisplayingRecord) return;
  const rec = currentDisplayingRecord;
  const key = `${normalizeVenue(rec.venue, rec.date)} (${rec.region})`;
  hideDetailView();
  switchToTab('venue');
  selectVenue(key);
}

// ★B3: 曲詳細モーダルから楽曲タブへ
function goSongFromDetail(songName) {
  closeSongDetailModal();
  hideDetailView();
  selectSong(songName);
}

// ★B6: この公演へのリンクをコピー
function copyLiveLink() {
  if (!currentDisplayingRecord) return;
  const rec = currentDisplayingRecord;
  const route = `#/live/${rec.date.replace(/-/g, '/')}/${encodeURIComponent(rec.venue)}`;
  let url = route;
  try {
    url = window.parent.location.origin + window.parent.location.pathname + route;
  } catch (e) {
    url = location.origin + location.pathname.replace(/index_LLDBLive\.html$/, '') + route;
  }
  const done = () => showLiveToast('リンクをコピーしたよ');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url).then(done).catch(() => fallbackCopyText(url, done));
  } else {
    fallbackCopyText(url, done);
  }
}

function fallbackCopyText(text, done) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); done(); } catch (e) { showLiveToast('コピーできなかったみたい'); }
  ta.remove();
}

function showLiveToast(msg) {
  let toast = document.getElementById('live-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'live-toast';
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  toast.classList.add('show');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toast.classList.remove('show'), 2200);
}

// ★B6: 親画面（シェル）へ現在のルートを通知
function notifyRoute(route) {
  try { window.parent.postMessage({ type: 'routeChanged', route }, '*'); } catch (e) {}
}

// ★B6: ルートを開く（シェルからの指示・共有リンク）
let pendingRoute = null;
function openRoute(route, retry) {
  if (!route) return;
  if (!isFullDataLoaded) {
    pendingRoute = route;
    return;
  }
  const parts = route.replace(/^#\//, '').split('/');
  const kind = parts[0];
  if (kind === 'tab' && parts[1]) {
    switchToTab(parts[1]);
  } else if (kind === 'song' && parts[1]) {
    selectSong(decodeURIComponent(parts.slice(1).join('/')));
  } else if (kind === 'live' && parts[1]) {
    let date, venue;
    if (/^\d{4}-\d{2}-\d{2}$/.test(parts[1])) {
      date = parts[1].replace(/-/g, '/');
      venue = parts[2] ? decodeURIComponent(parts.slice(2).join('/')) : '';
    } else {
      date = parts.slice(1, 4).join('/');
      venue = parts[4] ? decodeURIComponent(parts.slice(4).join('/')) : '';
    }
    const rec = allLiveRecords.find(r => r.date === date && (!venue || r.venue === venue))
      || allLiveRecords.find(r => r.date === date);
    if (rec) showLiveDetail(rec);
    else showLiveToast('リンクの公演が見つからなかったよ');
  } else if (kind === 'venue' && parts[1]) {
    const query = decodeURIComponent(parts.slice(1).join('/'));
    const keys = [...new Set(allLiveRecords.map(r => `${normalizeVenue(r.venue, r.date)} (${r.region})`))];
    const qBase = query.replace(/ \([^)]*\)$/, '');
    const qParts = qBase.split(' / ').map(p => p.trim()).filter(Boolean);
    let key = keys.find(k => k === query)
      || keys.find(k => k.includes(qBase))
      || keys.find(k => { const st = venueSearchText(k.replace(/ \([^)]*\)$/, '')); return qParts.some(p => st.includes(p) || k.includes(p)); });
    switchToTab('venue');
    if (key) selectVenue(key);
  }
}

// ★B1: ホームタブ描画
function computeAnniversaries() {
  const today = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }));
  const tm = today.getMonth() + 1, td = today.getDate();
  const isSame = (val) => {
    if (!val) return false;
    const d = new Date(new Date(val).toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }));
    return !isNaN(d.getTime()) && d.getMonth() + 1 === tm && d.getDate() === td;
  };
  const out = [];
  if (typeof listData !== 'undefined' && Array.isArray(listData)) {
    listData.forEach(item => { if (isSame(item.releaseDate)) out.push({ type: 'cd', data: item }); });
  }
  allLiveRecords.forEach(rec => { if (isSame(rec.date)) out.push({ type: 'live', data: rec }); });
  return out;
}

function renderHome() {
  const el = document.getElementById('home-content');
  if (!el) return;
  const today = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }));
  const todayStr = `${today.getFullYear()}/${String(today.getMonth() + 1).padStart(2, '0')}/${String(today.getDate()).padStart(2, '0')}`;

  const anniv = computeAnniversaries();
  let annivHtml = '';
  if (anniv.length > 0) {
    annivHtml = anniv.map(ev => {
      if (ev.type === 'live') {
        const y = today.getFullYear() - parseInt(ev.data.year);
        return `<button class="home-anniv-item" onclick="showLiveDetailByDate('${ev.data.date}', '${ev.data.venue.replace(/'/g, "\\'")}')"><span class="home-anniv-badge">🎤 ${y}年前</span><span>${ev.data.date} ${ev.data.tourName}<br><small>${venueEraName(ev.data.venue, ev.data.date)}</small></span></button>`;
      }
      const y = today.getFullYear() - new Date(ev.data.releaseDate).getFullYear();
      return `<button class="home-anniv-item" onclick="goSongTabSearch('${ev.data.title.replace(/'/g, "\\'")}')"><span class="home-anniv-badge">💿 ${y}年前</span><span>${ev.data.title}<br><small>${ev.data.type} 発売</small></span></button>`;
    }).join('');
  } else {
    annivHtml = '<p class="text-sm text-gray-500">今日は記念日がなかったよ。また明日ね。</p>';
  }

  const future = allLiveRecords.filter(r => r.date >= todayStr).sort((a, b) => a.date.localeCompare(b.date))[0];
  const latest = [...allLiveRecords].sort((a, b) => b.date.localeCompare(a.date))[0];
  let nextHtml = '';
  if (future) {
    const days = Math.round((new Date(future.date) - new Date(todayStr)) / 86400000);
    nextHtml = `<button class="home-next-live" onclick="showLiveDetailByDate('${future.date}', '${future.venue.replace(/'/g, "\\'")}')"><span class="home-next-days">あと${days}日</span><span>${future.date} ${future.tourName}<br><small>${venueEraName(future.venue, future.date)}</small></span></button>`;
  } else if (latest) {
    nextHtml = `<button class="home-next-live" onclick="showLiveDetailByDate('${latest.date}', '${latest.venue.replace(/'/g, "\\'")}')"><span class="home-next-days">直近</span><span>${latest.date} ${latest.tourName}<br><small>${venueEraName(latest.venue, latest.date)}</small></span></button>`;
  }

  let newHtml = '';
  if (newLivesCache.length > 0) {
    newHtml = `<div class="card-base bg-white mb-3"><h3 class="home-section-title">🆕 新しい公演が追加されたよ</h3>` +
      newLivesCache.slice(0, 5).map(r => `<button class="home-anniv-item" onclick="showLiveDetailByDate('${r.date}', '${r.venue.replace(/'/g, "\\'")}')"><span>${r.date} ${r.tourName}<br><small>${venueEraName(r.venue, r.date)}</small></span></button>`).join('') + `</div>`;
  }
  const favs = loadFavorites();
  const favLives = favs.lives.map(k => { const [d, v] = k.split('|'); return allLiveRecords.find(r => r.date === d && r.venue === v); }).filter(Boolean);
  let favHtml = '';
  if (favLives.length > 0 || favs.songs.length > 0) {
    favHtml = `<div class="card-base bg-white mb-3"><h3 class="home-section-title">⭐ お気に入り</h3>` +
      favLives.slice(0, 5).map(r => `<button class="home-anniv-item" onclick="showLiveDetailByDate('${r.date}', '${r.venue.replace(/'/g, "\\'")}')"><span>${r.date} ${r.tourName}<br><small>${venueEraName(r.venue, r.date)}</small></span></button>`).join('') +
      favs.songs.slice(0, 5).map(t => `<button class="home-anniv-item" onclick="selectSong('${t.replace(/'/g, "\\'")}')"><span>🎵 ${t}</span></button>`).join('') + `</div>`;
  }
  const recents = getRecentLives().map(x => allLiveRecords.find(r => r.date === x.date && r.venue === x.venue)).filter(Boolean);
  let recentHtml = '';
  if (recents.length > 0) {
    recentHtml = `<div class="card-base bg-white mb-3"><h3 class="home-section-title">🕘 最近見た公演</h3>` +
      recents.slice(0, 5).map(r => `<button class="home-anniv-item" onclick="showLiveDetailByDate('${r.date}', '${r.venue.replace(/'/g, "\\'")}')"><span>${r.date} ${r.tourName}<br><small>${venueEraName(r.venue, r.date)}</small></span></button>`).join('') + `</div>`;
  }

  el.innerHTML = `
    ${newHtml}
    <div class="card-base bg-white mb-3">
      <h3 class="home-section-title">🎉 今日は何の日？</h3>
      ${annivHtml}
    </div>
    ${favHtml}
    ${recentHtml}
    <div class="card-base bg-white mb-3">
      <h3 class="home-section-title">🎫 ${future ? '次のライブ' : 'いちばん新しい公演'}</h3>
      ${nextHtml}
    </div>
    <div class="card-base bg-white mb-3">
      <h3 class="home-section-title">🔀 探検</h3>
      <div class="home-link-grid">
        <button class="home-link" onclick="openRandomLive()">🎲 ランダム公演</button>
        <button class="home-link" onclick="switchToTab('song')">🎵 楽曲ランキング</button>
        <button class="home-link" onclick="switchToTab('venue')">📍 場所・会場</button>
        <button class="home-link" onclick="switchToTab('pattern')">📊 傾向</button>
        <button class="home-link" onclick="switchToTab('records')">🏆 参戦履歴</button>
        <button class="home-link" onclick="requestSwitchApp('trends')">📈 Trends</button>
        <button class="home-link" onclick="requestSwitchApp('songHelper')">🎧 SongHelper</button>
        <button class="home-link" onclick="requestSwitchApp('history')">💖 あなたの年表</button>
      </div>
      <p class="home-hint">💡 ランキングの見出しをダブルタップすると、何か起きるかも…？</p>
    </div>
    <div class="card-base bg-white mb-3">
      <h3 class="home-section-title">📝 更新履歴</h3>
      <button class="home-anniv-item" onclick="requestOpenAbout()"><span>Love Like DataBase の更新履歴を見る</span></button>
    </div>`;
  lucide.createIcons();
  if (newLivesCache.length > 0) { markLivesSeen(); }
}

function showLiveDetailByDate(date, venue) {
  const rec = allLiveRecords.find(r => r.date === date && r.venue === venue) || allLiveRecords.find(r => r.date === date);
  if (rec) showLiveDetail(rec);
}

function goSongTabSearch(title) {
  switchToTab('song');
  const input = document.getElementById('song-search-input');
  if (input) { input.value = title; input.dispatchEvent(new Event('input', { bubbles: true })); }
}

function openRandomLive() {
  const pool = allLiveRecords.filter(r => r.setlist && r.setlist.length > 0);
  if (pool.length === 0) return;
  showLiveDetail(pool[Math.floor(Math.random() * pool.length)]);
}

function requestSongHelper(song) {
  try { window.parent.postMessage({ type: 'openSongHelper', song }, '*'); } catch (e) {}
}

function requestSwitchApp(app) {
  try { window.parent.postMessage({ type: 'switchApp', app }, '*'); } catch (e) {}
}

function requestOpenAbout() {
  try { window.parent.postMessage({ type: 'openAbout' }, '*'); } catch (e) {}
}

// ★C5b: シートのスワイプダウンで閉じる
function setupSheetSwipe() {
  const sheet = document.getElementById('live-detail');
  if (!sheet || sheet._swipeReady) return;
  sheet._swipeReady = true;
  // ★修正(2026-12-14): ブラウザのスクロールと競合して指とシートがずれていたため、
  // ポインター操作で掴んだ瞬間からシートが指に1対1でついてくる形にした
  let startY = null, startX = null, dy = 0, dragging = false, pointerId = null;
  sheet.addEventListener('pointerdown', (e) => {
    if (sheet.scrollTop > 0) return;
    const header = sheet.querySelector('.sheet-header');
    const inHeader = header && header.contains(e.target);
    const nearTop = e.clientY - sheet.getBoundingClientRect().top <= 140;
    if (!inHeader && !nearTop) return;
    startY = e.clientY; startX = e.clientX; dy = 0; dragging = false; pointerId = e.pointerId;
  });
  sheet.addEventListener('pointermove', (e) => {
    if (startY === null || e.pointerId !== pointerId) return;
    const moveY = e.clientY - startY;
    const moveX = e.clientX - startX;
    if (!dragging) {
      if (moveY > 8 && moveY > Math.abs(moveX)) {
        dragging = true;
        sheet.style.transition = 'none';
        try { sheet.setPointerCapture(pointerId); } catch (_) {}
      } else if (Math.abs(moveY) > 8 || Math.abs(moveX) > 8) {
        startY = null; pointerId = null; return;
      } else return;
    }
    dy = Math.max(0, moveY);
    sheet.style.transform = `translateY(${dy}px)`;
    e.preventDefault();
  });
  const endDrag = () => {
    if (startY === null) return;
    if (dragging) {
      if (dy > 90) {
        sheet.style.transform = '';
        hideDetailView();
      } else {
        sheet.style.transition = 'transform 0.2s ease';
        sheet.style.transform = '';
        setTimeout(() => { sheet.style.transition = ''; }, 220);
      }
    }
    startY = null; startX = null; dy = 0; dragging = false; pointerId = null;
  };
  sheet.addEventListener('pointerup', endDrag);
  sheet.addEventListener('pointercancel', endDrag);
}

function copySetlist() {
  if (!currentDisplayingRecord) return;
  if (!confirm('セットリストをコピーしますか？')) return;

  let text = '';
  let songNum = 1;
  let medleyNum = 1;
  let inMedley = false;
  
  currentDisplayingRecord.setlist.forEach((s) => {
    if (s === '__MEDLEY_START__') {
        text += `${songNum++}. メドレー\n`;
        inMedley = true;
        medleyNum = 1;
        return;
    }
    if (s === '__MEDLEY_END__') {
        inMedley = false;
        return;
    }

    const cleanName = s.replace(/_アンコール(?: #\d+)?/g, '').trim();
    
    if (inMedley) {
        text += `  (${medleyNum++}) ${cleanName}\n`;
    } else {
        text += `${songNum++}. ${cleanName}\n`;
    }
  });
    
  navigator.clipboard.writeText(text).then(() => {
      alert('コピーしました！');
      safeTrackEvent('share', {
        method: 'clipboard',
        content_type: 'setlist',
        item_id: currentDisplayingRecord.tourName
      });
  }).catch(err => {
      console.error(err);
      alert('コピーに失敗しました');
  });
}

// -----------------------------------------------------------
// Search & Tab Control
// -----------------------------------------------------------

function searchVenue(venue) {
  ['tour-select', 'year-select', 'region-select', 'song-filter-input'].forEach(id => document.getElementById(id).value = '');
  document.getElementById('search-input').value = venue;
  switchToTab('search');
  applyFilters();
}

function searchRegion(region) {
  ['search-input', 'tour-select', 'year-select', 'song-filter-input'].forEach(id => document.getElementById(id).value = '');
  document.getElementById('region-select').value = region;
  switchToTab('search');
  applyFilters();
}

function selectSong(songName) {
  notifyRoute('#/song/' + encodeURIComponent(songName));
  document.getElementById('song-search-input').value = songName;
  switchToTab('song'); 
  renderSongRanking();
  renderLiveCountChart();
  renderTotalLiveCategorySummary(songName);
  document.getElementById('show-setlist-btn').style.display = 'inline-block';
}

function selectVenue(fullVenueName) {
    notifyRoute('#/venue/' + encodeURIComponent(fullVenueName));
  selectedVenueInfo = { type: 'venue', name: fullVenueName };
  document.getElementById('venue-search-input').value = fullVenueName;
  switchToTab('venue');
  document.querySelectorAll('.venue-tab').forEach(t => t.classList.remove('active'));
  document.querySelector('.venue-tab[data-venue-tab="venue"]').classList.add('active');
  document.getElementById('venue-ranking-container').style.display = 'block';
  document.getElementById('region-ranking-container').style.display = 'none';
  
  renderVenueRanking();
renderVenueLiveCountChart();
renderVenueCategorySummary();
renderVenueFacts();
document.getElementById('venue-show-setlist-btn').style.display = 'inline-block';
}

function selectRegion(regionName) {
  selectedVenueInfo = { type: 'region', name: regionName };
  document.getElementById('venue-search-input').value = regionName;
  switchToTab('venue');
  document.querySelectorAll('.venue-tab').forEach(t => t.classList.remove('active'));
  document.querySelector('.venue-tab[data-venue-tab="region"]').classList.add('active');
  document.getElementById('venue-ranking-container').style.display = 'none';
  document.getElementById('region-ranking-container').style.display = 'block';

  renderVenueRanking();
renderVenueLiveCountChart();
renderVenueCategorySummary();
renderVenueFacts();
document.getElementById('venue-show-setlist-btn').style.display = 'inline-block';
}

function switchToTab(tabId) {
    notifyRoute('#/tab/' + tabId);
    // ガード処理を削除（読み込み中でも切り替えを許可）
    document.querySelectorAll('.tab-item').forEach(t => t.classList.remove('active'));
    const targetTabItem = document.querySelector(`.tab-item[data-tab="${tabId}"]`);
    if (targetTabItem) targetTabItem.classList.add('active');

    document.querySelectorAll('.tab-content').forEach(c => c.style.display = 'none');
    const targetTabContent = document.getElementById(`tab-${tabId}`);
    if (targetTabContent) targetTabContent.style.display = 'block';

    document.getElementById('app').scrollTop = 0;
    lucide.createIcons();

    if (tabId === 'records') {
        renderRecordsTab();
    }

    if (tabId === 'home') {
        renderHome();
    }

    if (tabId === 'song') {
        // ★追加: タブ切り替え時に必ず再描画する
        renderSongRanking();
        renderLiveCountChart();
        
        // ★追加: 検索窓に曲名が入っていればそれを考慮して回数を再計算
        const currentSong = document.getElementById('song-search-input').value;
        renderTotalLiveCategorySummary(currentSong);
        
        // 既存のリサイズ処理
        if(chartInstances.liveCount) chartInstances.liveCount.resize();
    }
    if (tabId === 'pattern') {
        // ★追加: タブ切り替え時に必ず再描画する
        renderPatternStats();
        renderIntervalRanking(); // ★追加: 秘蔵期間ランキング
        renderCurrentIntervalRanking(); // ★追加: 更新中の秘蔵ランキング
        renderAlbumChart();
        fetchAndRenderVoteRanking(); // ★追加
    }
    if (tabId === 'venue') {
// ★追加: タブ切り替え時に必ず再描画する
renderVenueRanking();
renderVenueLiveCountChart();
renderVenueCategorySummary();
if(chartInstances.venueLiveCount) chartInstances.venueLiveCount.resize();
}
}

// -----------------------------------------------------------
// Records Tab (My LLDB)
// -----------------------------------------------------------

let userSongSortState = 'count-desc';

function switchUserSongSort(key) {
    if (userSongSortState.startsWith(key)) {
        userSongSortState = userSongSortState.endsWith('desc') ? key + '-asc' : key + '-desc';
    } else {
        userSongSortState = key + '-desc';
    }
    renderUserSongRanking();
}

function renderRecordsTab() { 
    // 文言リセット
    const labelEl = document.getElementById('user-stats-label');
    if (labelEl) labelEl.textContent = 'あなたの参戦回数';

    const isRegistered = userUserData.settings && userUserData.settings.syncId;
    const unregisteredDiv = document.getElementById('records-unregistered');
    const contentDiv = document.getElementById('records-content');

    // ★追加: データ読み込み中の表示（DOM破壊を防ぐため動的生成）
    let loadingDiv = document.getElementById('records-loading-indicator');
    
    if (!isFullDataLoaded) {
        contentDiv.classList.add('hidden');
        unregisteredDiv.classList.add('hidden'); // 未登録画面も隠す

        if (!loadingDiv) {
            loadingDiv = document.createElement('div');
            loadingDiv.id = 'records-loading-indicator';
            loadingDiv.className = 'text-center py-12';
            loadingDiv.innerHTML = '<div class="text-2xl mb-2 animate-bounce">🌱</div><p class="text-gray-400 text-sm">データ読み込み中...<br>少し待っててね</p>';
            // contentDivの親要素に追加（contentDivの直前）
            contentDiv.parentNode.insertBefore(loadingDiv, contentDiv);
        }
        return;
    }

    // 読み込み完了時はローディングを削除
    if (loadingDiv) loadingDiv.remove();

    if (!isRegistered) {
        unregisteredDiv.classList.remove('hidden');
        contentDiv.classList.add('hidden');
        return;
    }

    unregisteredDiv.classList.add('hidden');
    contentDiv.classList.remove('hidden');

    const attendedDates = Object.keys(userUserData.attendedLives || {});
    const attendedRecords = allLiveRecords.filter(r => attendedDates.includes(r.date));

    document.getElementById('user-total-attended').textContent = attendedDates.length;

    const allYearlyCounts = {};
    allLiveRecords.forEach(r => { if(r.year) allYearlyCounts[r.year] = (allYearlyCounts[r.year] || 0) + 1; });

    const userYearlyCounts = {};
    const catCounts = { pop: 0, rock: 0, aloha: 0, other: 0 };
    const breakdown = { pop: {}, rock: {}, aloha: {}, other: {} };
    
    // ★修正: 未聴の曲もリストに出すため、全曲を0回で初期化
    const songFreq = {};
    if (typeof songStats !== 'undefined') {
        Object.keys(songStats).forEach(song => {
            songFreq[song] = { count: 0, countNoMedley: 0, lastYear: 0 };
        });
    }

    attendedRecords.forEach(rec => {
        userYearlyCounts[rec.year] = (userYearlyCounts[rec.year] || 0) + 1;
        const shortName = (rec.shortTourName || '').toLowerCase();
        let catKey = 'other';
        if (shortName.includes('llp')) catKey = 'pop';
        else if (shortName.includes('llr')) catKey = 'rock';
        else if (shortName.includes('lla')) catKey = 'aloha';
        catCounts[catKey]++;

        if (rec.year) {
            if (!breakdown[catKey][rec.year]) breakdown[catKey][rec.year] = 0;
            breakdown[catKey][rec.year]++;
        }

        let inMedley = false;
        rec.setlist.forEach(s => {
            if (s === '__MEDLEY_START__') { inMedley = true; return; }
            if (s === '__MEDLEY_END__') { inMedley = false; return; }
            const clean = s.replace(/_アンコール/g, '').replace(/#\d+$/g, '').trim();
            if (!clean || clean === 'メドレー' || clean.includes('[') || clean.includes(']')) return;

            if (!songFreq[clean]) songFreq[clean] = { count: 0, countNoMedley: 0, lastYear: 0 };
            songFreq[clean].count++;
            if (!inMedley) songFreq[clean].countNoMedley++;
            if (parseInt(rec.year) > songFreq[clean].lastYear) songFreq[clean].lastYear = parseInt(rec.year);
        });
    });

    document.getElementById('user-category-counts').innerHTML = `
        <div class="grid grid-cols-2 gap-x-2 gap-y-1 text-base">
            <p class="text-pop truncate">・Pop: ${catCounts.pop}</p>
            <p class="text-aloha truncate">・Aloha: ${catCounts.aloha}</p>
            <p class="text-rock truncate">・Rock: ${catCounts.rock}</p>
            <p class="text-event truncate">・Event: ${catCounts.other}</p>
        </div>
    `;

    renderUserCharts(allYearlyCounts, userYearlyCounts, catCounts, null, breakdown);

    window.currentUserSongStats = songFreq;
    renderUserSongRanking();
}

function renderUserCharts(allYearly, userYearly, cat, targetSong = null, breakdown = null) {
    const ctxYear = document.getElementById('user-yearly-chart').getContext('2d');
    if (chartInstances.userYearly) chartInstances.userYearly.destroy();

    const years = Object.keys(allYearly).sort();
    let datasets = [];

    const getDatalabelsConfig = () => {
        return {
            display: (ctx) => {
                const dsIndex = ctx.datasetIndex;
                const dataIndex = ctx.dataIndex;
                const datasets = ctx.chart.data.datasets;
                
                if (datasets[dsIndex].data[dataIndex] === 0) return false;

                for (let i = dsIndex + 1; i <= 3; i++) {
                    if (datasets[i].data[dataIndex] > 0) {
                        return false; 
                    }
                }
                return true; 
            },
            color: 'gray',
            anchor: 'end',
            align: 'end',
            offset: -2,
            font: { size: 10, weight: 'bold' },
            formatter: (value, ctx) => {
                const idx = ctx.dataIndex;
                const ds = ctx.chart.data.datasets;
                return ds[0].data[idx] + ds[1].data[idx] + ds[2].data[idx] + ds[3].data[idx];
            }
        };
    };

    if (targetSong) {
        const songBreakdown = { pop: {}, rock: {}, aloha: {}, other: {} };
        const attendedDates = Object.keys(userUserData.attendedLives || {});
        const isMedleyIncluded = document.getElementById('user-medley-toggle').checked;

        allLiveRecords.forEach(rec => {
            if (!attendedDates.includes(rec.date)) return;

            let count = 0;
            let inMedley = false;
            rec.setlist.forEach(s => {
                if (s === '__MEDLEY_START__') { inMedley = true; return; }
                if (s === '__MEDLEY_END__') { inMedley = false; return; }
                if (!isMedleyIncluded && inMedley) return;

                const clean = s.replace(/_アンコール/g, '').replace(/#\d+$/g, '').trim();
                if (clean === targetSong) count++;
            });

            if (count > 0 && rec.year) {
                const shortName = (rec.shortTourName || '').toLowerCase();
                let catKey = 'other';
                if (shortName.includes('llp')) catKey = 'pop';
                else if (shortName.includes('llr')) catKey = 'rock';
                else if (shortName.includes('lla')) catKey = 'aloha';
                
                songBreakdown[catKey][rec.year] = (songBreakdown[catKey][rec.year] || 0) + 1;
            }
        });

        const datalabelsConfig = getDatalabelsConfig();

        datasets = [
            { label: 'Pop', data: years.map(y => songBreakdown.pop[y] || 0), backgroundColor: THEME_COLORS.POP, stack: 'stack1', borderRadius: 2, datalabels: datalabelsConfig },
            { label: 'Rock', data: years.map(y => songBreakdown.rock[y] || 0), backgroundColor: THEME_COLORS.ROCK, stack: 'stack1', borderRadius: 2, datalabels: datalabelsConfig },
            { label: 'Aloha', data: years.map(y => songBreakdown.aloha[y] || 0), backgroundColor: THEME_COLORS.ALOHA, stack: 'stack1', borderRadius: 2, datalabels: datalabelsConfig },
            { label: 'Other', data: years.map(y => songBreakdown.other[y] || 0), backgroundColor: THEME_COLORS.EVENT, stack: 'stack1', borderRadius: 2, datalabels: datalabelsConfig },
            {
                label: 'その他参戦',
                data: years.map(y => {
                    const listenedCount = (songBreakdown.pop[y] || 0) + (songBreakdown.rock[y] || 0) + (songBreakdown.aloha[y] || 0) + (songBreakdown.other[y] || 0);
                    return Math.max(0, (userYearly[y] || 0) - listenedCount);
                }),
                backgroundColor: THEME_COLORS.BG_GRAY_ALPHA,
                borderColor: THEME_COLORS.BG_GRAY_ALPHA,
                borderWidth: 1,
                borderRadius: 4,
                stack: 'stack1',
                datalabels: { display: false }
            }
        ];

    } else {
        if (breakdown) {
            const datalabelsConfig = getDatalabelsConfig();

            datasets = [
                { label: 'Pop', data: years.map(y => breakdown.pop[y] || 0), backgroundColor: THEME_COLORS.POP, stack: 'stack1', borderRadius: 2, datalabels: datalabelsConfig },
                { label: 'Rock', data: years.map(y => breakdown.rock[y] || 0), backgroundColor: THEME_COLORS.ROCK, stack: 'stack1', borderRadius: 2, datalabels: datalabelsConfig },
                { label: 'Aloha', data: years.map(y => breakdown.aloha[y] || 0), backgroundColor: THEME_COLORS.ALOHA, stack: 'stack1', borderRadius: 2, datalabels: datalabelsConfig },
                { label: 'Event/Other', data: years.map(y => breakdown.other[y] || 0), backgroundColor: THEME_COLORS.EVENT, stack: 'stack1', borderRadius: 2, datalabels: datalabelsConfig },
                {
                    label: '未参戦 (全ライブ)',
                    data: years.map(y => Math.max(0, (allYearly[y] || 0) - (userYearly[y] || 0))),
                    backgroundColor: 'rgba(226, 232, 240, 0.5)',
                    borderColor: 'rgba(226, 232, 240, 1)',
                    borderWidth: 1,
                    borderRadius: 4,
                    stack: 'stack1',
                    datalabels: { display: false }
                }
            ];
        }
    }

    chartInstances.userYearly = new Chart(ctxYear, {
        type: 'bar',
        data: { labels: years, datasets: datasets },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { 
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        footer: (tooltipItems) => {
                            let total = 0;
                            tooltipItems.forEach(t => { 
                                total += t.parsed.y; 
                            });
                            return 'Total: ' + total;
                        }
                    }
                }
            },
            scales: {
                y: { stacked: true, beginAtZero: true, min: 0, ticks: { font: { size: 10 }, stepSize: 5 } },
                x: { stacked: true, ticks: { font: { size: 10 }, maxRotation: 90, minRotation: 90, autoSkip: false } }
            }
        },
        plugins: [ChartDataLabels]
    });

    const ctxCat = document.getElementById('user-category-doughnut').getContext('2d');
    if (chartInstances.userCategory) chartInstances.userCategory.destroy();
    chartInstances.userCategory = new Chart(ctxCat, {
        type: 'doughnut',
        data: {
            labels: ['Pop', 'Rock', 'Aloha', 'Other'],
            datasets: [{
                data: [cat.pop, cat.rock, cat.aloha, cat.other],
                backgroundColor: [THEME_COLORS.POP, THEME_COLORS.ROCK, THEME_COLORS.ALOHA, THEME_COLORS.EVENT],
                borderWidth: 0
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '70%',
            plugins: { legend: { display: false }, tooltip: { enabled: false } }
        }
    });
}

function renderUserSongRanking() {
  const container = document.getElementById('user-song-ranking-container');
  if (!container) return;
  const searchInputText = document.getElementById('record-song-search').value.toLowerCase();
  const isMedley = document.getElementById('user-medley-toggle').checked;
  const stats = window.currentUserSongStats || {};

  const countIcon = document.getElementById('user-sort-icon-count');
  const yearIcon = document.getElementById('user-sort-icon-year');
  [countIcon, yearIcon].forEach(icon => {
      icon.setAttribute('data-lucide', 'chevrons-up-down');
      icon.classList.remove('text-aiko-red');
      icon.classList.add('text-gray-300');
  });
  const activeIcon = userSongSortState.startsWith('count') ? countIcon : yearIcon;
  activeIcon.classList.remove('text-gray-300');
  activeIcon.classList.add('text-aiko-red');
  activeIcon.setAttribute('data-lucide', userSongSortState.endsWith('desc') ? 'chevron-down' : 'chevron-up');
  lucide.createIcons();

  const list = Object.entries(stats)
    .filter(([name]) => name.toLowerCase().includes(searchInputText))
    .map(([name, data]) => ({ 
      name, 
      count: isMedley ? data.count : data.countNoMedley,
      lastYear: data.lastYear 
    }))
    // ★修正: 0回の曲も表示するためフィルタ(.filter(item => item.count > 0))を削除
    .sort((a, b) => {
      if (userSongSortState === 'count-desc') return b.count - a.count || b.lastYear - a.lastYear;
      if (userSongSortState === 'count-asc') return a.count - b.count || a.lastYear - b.lastYear;
      if (userSongSortState === 'year-desc') return b.lastYear - a.lastYear || b.count - a.count;
      // ★修正: 古い順のとき、未聴(0年)は一番下に持っていく
      if (userSongSortState === 'year-asc') {
          if (a.lastYear === 0) return 1;
          if (b.lastYear === 0) return -1;
          return a.lastYear - b.lastYear || b.count - a.count;
      }
      return 0;
    });

  document.getElementById('user-total-songs').textContent = list.length;

  let currentRank = 0;
  let lastVal = -1;
  let skip = 1;

  container.innerHTML = list.map((item, i) => {
    if (item.count !== lastVal) {
      if (lastVal !== -1) { currentRank += skip; skip = 1; } 
      else { currentRank = 1; }
      lastVal = item.count;
    } else {
      skip++;
    }

    const rankColor = currentRank <= 3 && searchInputText === '' ? ['text-aiko-pink','text-aiko-yellow','text-aiko-blue'][currentRank-1] : 'text-gray-300';
    // ★修正: 未聴の場合は (ー) と表示する
    const yearText = item.lastYear > 0 ? `(${item.lastYear}年)` : '(ー)';

    return `
      <div class="card-base p-3 mb-2 clickable-item flex items-center border border-gray-100 bg-white" onclick="selectUserSong('${item.name.replace(/'/g, "\\'")}')">
        <span class="rank-number ${rankColor}">${currentRank}</span>
        <span class="song-title text-gray-700">${item.name}</span>
        <span class="song-count">${item.count} <span>回</span></span>
        <span class="text-[11px] text-gray-400 ml-2 w-14 text-right">${yearText}</span>
      </div>`;
  }).join('');
}
  
function renderSongRanking() {
  const container = document.getElementById('song-ranking-container');
  if (!container) return;

  // ★追加: データ読み込み中の表示
  if (!isFullDataLoaded) {
      container.innerHTML = '<div class="text-center py-12"><div class="text-2xl mb-2 animate-bounce">🌱</div><p class="text-gray-400 text-sm">データ読み込み中...<br>少し待っててね</p></div>';
      return;
  }

  const sortOrder = songSortState;
  const searchTerm = document.getElementById('song-search-input').value.toLowerCase();

  updateSortIcons();

  const isMedleyIncluded = document.getElementById('medley-toggle').checked;
  const targetStats = isMedleyIncluded ? songStats : songStatsNoMedley;
  const targetYears = isMedleyIncluded ? songLastYears : songLastYearsNoMedley;

  const sortedSongs = Object.entries(targetStats)
    .filter(([song]) => song.toLowerCase().startsWith(searchTerm))
    .map(([song, count]) => ({ song, count, year: targetYears[song] || 0 }))
    .sort((a, b) => {
    if (sortOrder === 'count-desc') return b.count - a.count || b.year - a.year;
    if (sortOrder === 'count-asc') return a.count - b.count || a.year - b.year;
    if (sortOrder === 'year-desc') return b.year - a.year || b.count - a.count;
    if (sortOrder === 'year-asc') {
    if (a.year === 0) return 1;
    if (b.year === 0) return -1;
    return a.year - b.year || b.count - a.count;
    }
    return 0;
    });

  document.getElementById('total-songs').textContent = Object.keys(songStats).length;

  let currentRank = 0;
  let lastVal = -1;
  let skip = 1;

  container.innerHTML = sortedSongs.map((item, index) => {
    if (item.count !== lastVal) {
      if (lastVal !== -1) {
        currentRank += skip;
        skip = 1;
      } else {
        currentRank = 1;
      }
      lastVal = item.count;
    } else {
      skip++;
    }

    const rankColor = currentRank <= 3 && searchTerm === '' ? ['text-aiko-pink','text-aiko-yellow','text-aiko-blue'][currentRank-1] : 'text-gray-300';
    const yearText = item.year > 0 ? `(${item.year}年)` : '(ー)';

    return `
    <div class="card-base p-3 mb-2 clickable-item flex items-center border border-gray-100 bg-white" onclick="selectSong('${item.song.replace(/'/g, "\\'")}')">
    <span class="rank-number ${rankColor}">${currentRank}</span>
    <span class="song-title text-gray-700">${item.song}</span>
    <span class="song-count">${item.count} <span>回</span></span>
    <span class="text-[11px] text-gray-400 ml-2 w-14 text-right">${yearText}</span>
    </div>`}).join('');
}

function updateSongSort(key) {
    if (songSortState.startsWith(key)) {
        songSortState = songSortState.endsWith('desc') ? key + '-asc' : key + '-desc';
    } else {
        songSortState = key + '-desc';
    }
    renderSongRanking();
}

function updateSortIcons() {
    const countIcon = document.getElementById('sort-icon-count');
    const yearIcon = document.getElementById('sort-icon-year');
    if (!countIcon || !yearIcon) return;

    [countIcon, yearIcon].forEach(icon => {
        icon.setAttribute('data-lucide', 'chevrons-up-down');
        icon.classList.remove('text-aiko-red');
        icon.classList.add('text-gray-300');
    });

    const activeIcon = songSortState.startsWith('count') ? countIcon : yearIcon;
    activeIcon.classList.remove('text-gray-300');
    activeIcon.classList.add('text-aiko-red');
    activeIcon.setAttribute('data-lucide', songSortState.endsWith('desc') ? 'chevron-down' : 'chevron-up');

    lucide.createIcons();
}

function renderPatternStats() {
  const types = ['opening', 'encore', 'last'];
  
  if (!isFullDataLoaded) {
      types.forEach(type => {
          const container = document.getElementById(type + '-songs');
          if (container) container.innerHTML = '<div class="text-center py-8"><div class="text-xl mb-1 animate-bounce">🌱</div><p class="text-gray-400 text-xs">データ読み込み中...<br>少し待っててね</p></div>';
      });
      return;
  }

  types.forEach(type => {
    const container = document.getElementById(type + '-songs');
    if (!container) return;
    const sortedData = Object.entries(patternStats[type + 'Songs']).sort((a, b) => b[1] - a[1]);
    
    let currentRank = 1;
    let currentVal = -1;
    let rankResults = [];

    for (let i = 0; i < sortedData.length; i++) {
        const count = sortedData[i][1];
        const song = sortedData[i][0];
        
        if (currentVal === -1) {
            currentVal = count;
        } else if (count < currentVal) {
            currentRank++;
            currentVal = count;
        }
        
        if (currentRank > 10) break;

        rankResults.push({ rank: currentRank, song: song, count: count });
    }

    if (rankResults.length === 0) {
        container.innerHTML = '<p class="text-center text-gray-400 my-4 text-xs">データがありません</p>';
        return;
    }

    container.innerHTML = rankResults.map((item, i) => {
      const rankColor = item.rank === 1 ? 'text-aiko-pink' : item.rank === 2 ? 'text-aiko-yellow' : item.rank === 3 ? 'text-aiko-blue' : 'text-gray-300';
      const borderClass = i !== rankResults.length - 1 ? 'border-b border-gray-100' : '';
      return `<div class="py-3 clickable-item flex items-center ${borderClass}" onclick="showModal('${item.song.replace(/'/g, "\\'")}', '${type}')">
        <span class="rank-number ${rankColor} w-6 text-center shrink-0">${item.rank}</span>
        <span class="song-title text-gray-700">${item.song}</span>
        <span class="song-count">${item.count} <span>回</span></span>
      </div>`
    }).join('');
  });
}

// ★追加: 秘蔵期間が長かった曲ランキング
function renderIntervalRanking() {
  const container = document.getElementById('interval-songs');
  if (!container) return;

  if (!isFullDataLoaded) {
      container.innerHTML = '<div class="text-center py-8"><div class="text-xl mb-1 animate-bounce">🌱</div><p class="text-gray-400 text-xs">データ読み込み中...<br>少し待っててね</p></div>';
      return;
  }

  const intervals = {};
  const sortedRecords = [...allLiveRecords].sort((a, b) => new Date(a.date) - new Date(b.date));

  sortedRecords.forEach(rec => {
    if (!rec.year) return;
    const currentYear = parseInt(rec.year);
    const playedSongs = new Set();
    
    rec.setlist.forEach(s => {
      if (s === '__MEDLEY_START__' || s === '__MEDLEY_END__') return;
      const clean = s.replace(/_アンコール/g, '').replace(/#\d+$/g, '').trim();
      if (clean && clean !== 'メドレー' && !clean.includes('[') && !clean.includes(']')) playedSongs.add(clean);
    });

    playedSongs.forEach(song => {
      if (!intervals[song]) {
        intervals[song] = { lastYear: currentYear, maxInt: 0, details: "" };
      } else {
        const diff = currentYear - intervals[song].lastYear;
        if (diff > intervals[song].maxInt) {
          intervals[song].maxInt = diff;
          intervals[song].details = `${intervals[song].lastYear}年 → ${currentYear}年`;
        }
        intervals[song].lastYear = currentYear;
      }
    });
  });

  const sortedIntervals = Object.entries(intervals)
    .filter(x => x[1].maxInt > 0)
    .sort((a, b) => b[1].maxInt - a[1].maxInt);

  let currentRank = 1;
  let currentVal = -1;
  let rankResults = [];
  
  for (let i = 0; i < sortedIntervals.length; i++) {
      if (currentVal === -1) {
          currentVal = sortedIntervals[i][1].maxInt;
      } else if (sortedIntervals[i][1].maxInt < currentVal) {
          currentRank++;
          currentVal = sortedIntervals[i][1].maxInt;
      }
      
      // TOP10順位まで取得（同率含む）
      if (currentRank > 10) break;

      rankResults.push({
          rank: currentRank,
          song: sortedIntervals[i][0],
          years: sortedIntervals[i][1].maxInt,
          details: sortedIntervals[i][1].details
      });
  }

  if (rankResults.length === 0) {
      container.innerHTML = '<p class="text-center text-gray-400 my-4 text-xs">データがありません</p>';
      return;
  }

  let html = '';
  rankResults.forEach((item, index) => {
      const rankColor = item.rank === 1 ? 'text-aiko-pink' : item.rank === 2 ? 'text-aiko-yellow' : item.rank === 3 ? 'text-aiko-blue' : 'text-gray-300';
      const borderClass = index !== rankResults.length - 1 ? 'border-b border-gray-100' : '';
      
      html += `<div class="py-3 clickable-item flex items-center justify-between ${borderClass}" onclick="selectSong('${item.song.replace(/'/g, "\\'")}')">
          <div class="flex items-center flex-1 overflow-hidden pr-2">
              <span class="rank-number ${rankColor} w-6 text-center shrink-0">${item.rank}</span>
              <span class="song-title text-gray-700 truncate">${item.song}</span>
          </div>
          <div class="text-right shrink-0">
              <div class="font-bold text-aiko-red text-sm leading-tight">${item.years} <span class="text-[10px] font-normal text-gray-500">年振り</span></div>
              <div class="text-[9px] text-gray-400 mt-0.5">${item.details}</div>
          </div>
      </div>`;
  });

  container.innerHTML = html;
}

// ★追加: 秘蔵期間が長い曲（更新中）ランキング
function renderCurrentIntervalRanking() {
  const container = document.getElementById('current-interval-songs');
  if (!container) return;

  if (!isFullDataLoaded) {
      container.innerHTML = '<div class="text-center py-8"><div class="text-xl mb-1 animate-bounce">🌱</div><p class="text-gray-400 text-xs">データ読み込み中...<br>少し待っててね</p></div>';
      return;
  }

  // ★修正: 確実に「今年（現在）」を基準にする
  const currentYearNow = new Date().getFullYear();

  const lastPlayedYear = {};

  allLiveRecords.forEach(rec => {
    if (!rec.year) return;
    const recYear = parseInt(rec.year);
    
    rec.setlist.forEach(s => {
      if (s === '__MEDLEY_START__' || s === '__MEDLEY_END__') return;
      const clean = s.replace(/_アンコール/g, '').replace(/#\d+$/g, '').trim();
      if (clean && clean !== 'メドレー' && !clean.includes('[') && !clean.includes(']')) {
          if (!lastPlayedYear[clean] || recYear > lastPlayedYear[clean]) {
              lastPlayedYear[clean] = recYear;
          }
      }
    });
  });

  const intervals = [];
  Object.keys(lastPlayedYear).forEach(song => {
      const diff = currentYearNow - lastPlayedYear[song]; 
      if (diff > 0) {
          intervals.push({
              song: song,
              years: diff,
              lastYear: lastPlayedYear[song]
          });
      }
  });

  intervals.sort((a, b) => b.years - a.years);

  let currentRank = 1;
  let currentVal = -1;
  let rankResults = [];
  
  for (let i = 0; i < intervals.length; i++) {
      if (currentVal === -1) {
          currentVal = intervals[i].years;
      } else if (intervals[i].years < currentVal) {
          currentRank++;
          currentVal = intervals[i].years;
      }
      
      // TOP10順位まで取得（同率含む）
      if (currentRank > 10) break;

      rankResults.push({
          rank: currentRank,
          song: intervals[i].song,
          years: intervals[i].years,
          details: `${intervals[i].lastYear}年 → 現在`
      });
  }

  if (rankResults.length === 0) {
      container.innerHTML = '<p class="text-center text-gray-400 my-4 text-xs">データがありません</p>';
      return;
  }

  let html = '';
  rankResults.forEach((item, index) => {
      const rankColor = item.rank === 1 ? 'text-aiko-pink' : item.rank === 2 ? 'text-aiko-yellow' : item.rank === 3 ? 'text-aiko-blue' : 'text-gray-300';
      const borderClass = index !== rankResults.length - 1 ? 'border-b border-gray-100' : '';
      
      html += `<div class="py-3 clickable-item flex items-center justify-between ${borderClass}" onclick="selectSong('${item.song.replace(/'/g, "\\'")}')">
          <div class="flex items-center flex-1 overflow-hidden pr-2">
              <span class="rank-number ${rankColor} w-6 text-center shrink-0">${item.rank}</span>
              <span class="song-title text-gray-700 truncate">${item.song}</span>
          </div>
          <div class="text-right shrink-0">
              <div class="font-bold text-aiko-red text-sm leading-tight">${item.years} <span class="text-[10px] font-normal text-gray-500">年</span></div>
              <div class="text-[9px] text-gray-400 mt-0.5">${item.details}</div>
          </div>
      </div>`;
  });

  container.innerHTML = html;
}

// ★追加: 投票ランキングデータの取得と描画
async function fetchAndRenderVoteRanking() {
  const container = document.getElementById('vote-ranking-container');
  if (!container) return;

  // ★修正: 前回の結果があれば、まずそれを即座に表示する（裏で最新を取得し直す）
  if (voteRankingCache) {
    renderVoteRanking(container, voteRankingCache);
  } else {
    container.innerHTML = '<div class="card-base bg-white p-4 text-center text-sm text-gray-400"><i class="animate-spin w-4 h-4 border-2 border-gray-400 border-t-transparent rounded-full inline-block align-middle mr-2"></i>最新のランキングを取得中...</div>';
  }

  try {
    const response = await fetch(`${API_URL}?action=getVoteRanking`);
    if (!response.ok) throw new Error('Network error');
    const result = await response.json();

    if (result.status === 'success' && result.rankings && result.rankings.length > 0) {
      isVoteRankingLoaded = true;
      voteRankingCache = result.rankings;
      renderVoteRanking(container, voteRankingCache);
    } else if (!voteRankingCache) {
      container.innerHTML = '<div class="card-base bg-white p-4 text-center text-sm text-gray-400">まだ投票データがありません</div>';
    }
  } catch (error) {
    console.error('Error fetching vote ranking:', error);
    if (!voteRankingCache) {
      container.innerHTML = '<div class="card-base bg-white p-4 text-center text-sm text-red-400">データの取得に失敗しました</div>';
    }
  }
}

function toggleVoteOverflow(btn) {
  const card = btn.closest('.card-base') || btn.parentElement;
  const items = card.querySelectorAll('.vote-overflow-item');
  const expanding = items.length && items[0].style.display === 'none';
  items.forEach(el => el.style.display = expanding ? 'flex' : 'none');
  btn.textContent = expanding ? 'たたむ' : `同率の曲をすべて見る（残り${items.length}曲）`;
}

function renderVoteRanking(container, rankings) {
  let html = '';

  rankings.forEach((q, index) => {
    let itemsHtml = '';

    if (q.items.length === 0) {
      itemsHtml = '<p class="text-xs text-gray-400 py-2 text-center">まだ投票がありません</p>';
    } else {
      // 順位計算用の変数
      let currentRank = 0;
      let lastVal = -1;
      let skip = 1;

      // 全件表示しつつ、同票なら同じ順位にする
      itemsHtml = q.items.map((item, i) => {
        if (item.count !== lastVal) {
          if (lastVal !== -1) { currentRank += skip; skip = 1; } 
          else { currentRank = 1; }
          lastVal = item.count;
        } else {
          skip++;
        }

        const rankColor = currentRank <= 3 ? ['text-aiko-pink','text-aiko-yellow','text-aiko-blue'][currentRank-1] : 'text-gray-400';
        return `
        <div class="flex items-center justify-between py-2 border-b border-gray-50 last:border-0${i >= 10 ? ' vote-overflow-item' : ''}"${i >= 10 ? ' style="display:none"' : ''}>
          <div class="flex items-center gap-2 overflow-hidden">
            <span class="font-bold italic ${rankColor} w-5 text-center text-xs">${currentRank}</span>
            <span class="text-sm font-bold text-gray-700 truncate">${item.song}</span>
          </div>
          <span class="text-[10px] font-bold text-gray-400 whitespace-nowrap">${item.count}票</span>
        </div>`;
      }).join('');
      if (q.items.length > 10) {
        itemsHtml += `<button class="vote-expand-btn" onclick="toggleVoteOverflow(this)">同率の曲をすべて見る（残り${q.items.length - 10}曲）</button>`;
      }
    }

   // アコーディオンUI (全件表示)
    html += `
    <details class="card-base bg-white p-0 shadow-sm border border-gray-100 overflow-hidden group">
      <summary class="flex items-center justify-between px-4 py-1.5 cursor-pointer list-none bg-white">
        <div class="text-sm font-bold text-gray-700 pr-2">
          <span class="text-aiko-red mr-1">Q${index + 1}.</span> ${q.title}
        </div>
        <i data-lucide="chevron-down" class="w-4 h-4 text-gray-400 transition-transform group-open:rotate-180"></i>
      </summary>
      <div class="px-4 pb-4 border-t border-gray-50">
        ${itemsHtml}
      </div>
    </details>`;
  });

  container.innerHTML = html;
  if(typeof lucide !== 'undefined') lucide.createIcons(); // アイコン再描画
}

function renderVenueRanking() {
  const venueContainer = document.getElementById('venue-ranking-container');
  const regionContainer = document.getElementById('region-ranking-container');
  if (!venueContainer || !regionContainer) return;

  // ★追加: データ読み込み中の表示
  if (!isFullDataLoaded) {
      const loadingHtml = '<div class="text-center py-12"><div class="text-2xl mb-2 animate-bounce">🌱</div><p class="text-gray-400 text-sm">データ読み込み中...<br>少し待っててね</p></div>';
      venueContainer.innerHTML = loadingHtml;
      regionContainer.innerHTML = loadingHtml;
      return;
  }

  const vcs = {}, rcs = {};
  allLiveRecords.forEach(rec => {
    const venueKey = rec.region === 'オンライン' ? 'オンライン' : `${normalizeVenue(rec.venue, rec.date)} (${rec.region})`;
    vcs[venueKey] = (vcs[venueKey] || 0) + 1;
    if (rec.region) rcs[rec.region] = (rcs[rec.region] || 0) + 1;
  });

  const searchTerm = document.getElementById('venue-search-input').value.toLowerCase();
  const rankColors = ['text-aiko-pink', 'text-aiko-yellow', 'text-aiko-blue'];

  const filteredVenues = Object.entries(vcs)
    .filter(([name]) => venueSearchText(name.split(' (')[0]).toLowerCase().includes(searchTerm) || name.toLowerCase().includes(searchTerm))
    .sort((a, b) => b[1] - a[1]);

  venueContainer.innerHTML = filteredVenues.map(([name, count], i) => {
    const venueOnly = name.split(' (')[0];
    const regionPart = name.slice(venueOnly.length);
    const vinfo = VENUE_ERAS[venueOnly];
    let displayName = name;
    if (vinfo) {
      const formerNames = [...new Set([vinfo.base, ...vinfo.eras.map(e => e[1])])].filter(n => n !== vinfo.current);
      const subParts = [];
      if (formerNames.length) subParts.push(`旧・${formerNames.join('、')}`);
      if (vinfo.formal) subParts.push(`正式名称・${vinfo.formal}`);
      displayName = `${vinfo.current}${regionPart}` + (subParts.length ? `<span class="venue-former-name">${subParts.join('　')}</span>` : '');
    }
    return `
    <div class="card-base p-3 mb-2 clickable-item flex items-center border border-gray-100 bg-white" onclick="selectVenue('${name.replace(/'/g, "\\'")}')">
      <span class="rank-number ${i < 3 && searchTerm === '' ? rankColors[i] : 'text-gray-300'}">${filteredVenues.findIndex(v => v[0] === name) + 1}</span>
      <span class="venue-name text-gray-700">${displayName}</span>
      <span class="song-count">${count} <span>回</span></span>
    </div>`;
  }).join('');

  const filteredRegions = Object.entries(rcs)
    .filter(([name]) => name.toLowerCase().includes(searchTerm))
    .sort((a, b) => b[1] - a[1]);

  let regionHtml = filteredRegions.map(([name, count], i) => `
    <div class="card-base p-3 mb-2 clickable-item flex items-center border border-gray-100 bg-white" onclick="selectRegion('${name.replace(/'/g, "\\'")}')">
      <span class="rank-number ${i < 3 && searchTerm === '' ? rankColors[i] : 'text-gray-300'}">${filteredRegions.findIndex(r => r[0] === name) + 1}</span>
      <span class="venue-name text-gray-700">${name}</span>
      <span class="song-count">${count} <span>回</span></span>
    </div>`).join('');

  if (searchTerm === '') {
    const allRegions = ['北海道','青森県','岩手県','宮城県','秋田県','山形県','福島県','茨城県','栃木県','群馬県','埼玉県','千葉県','東京都','神奈川県','新潟県','富山県','石川県','福井県','山梨県','長野県','岐阜県','静岡県','愛知県','三重県','滋賀県','京都府','大阪府','兵庫県','奈良県','和歌山県','鳥取県','島根県','岡山県','広島県','山口県','徳島県','香川県','愛媛県','高知県','福岡県','佐賀県','長崎県','熊本県','大分県','宮崎県','鹿児島県','沖縄県'];
    const heldRegions = new Set(Object.keys(rcs));
    const zeroRegions = allRegions.filter(r => !heldRegions.has(r));
    if (zeroRegions.length > 0) {
      regionHtml += '<div class="mt-6 mb-3 px-1"><h4 class="font-bold text-gray-500 text-sm">開催なし</h4></div>';
      regionHtml += zeroRegions.sort().map(region =>
        `<div class="card-base p-3 mb-2 flex items-center opacity-50 bg-gray-50 border border-gray-100">
          <span class="rank-number text-gray-300 text-sm" style="min-width:30px;">-</span>
          <span class="venue-name text-gray-500">${region}</span>
          <span class="song-count text-gray-400">0 <span>回</span></span>
        </div>`
      ).join('');
    }
  }
  regionContainer.innerHTML = regionHtml;
}

// -----------------------------------------------------------
// Event Listeners & Interaction
// -----------------------------------------------------------

function updateSongFilterClearBtn() {
  const btn = document.getElementById('song-filter-clear');
  const input = document.getElementById('song-filter-input');
  if (btn && input) btn.style.display = input.value ? 'flex' : 'none';
}

function clearAllFiltersFromEmpty() {
  document.getElementById('clear-all-btn').click();
}

function setupEventListeners() {
  ['search-input', 'tour-select', 'year-select', 'region-select', 'song-filter-input'].forEach(id => {
    document.getElementById(id).addEventListener(id.includes('select') ? 'change' : 'input', applyFilters);
  });

  document.getElementById('clear-all-btn').addEventListener('click', () => {
    ['search-input', 'tour-select', 'year-select', 'region-select'].forEach(id => document.getElementById(id).value = '');
    const songInput = document.getElementById('song-filter-input');
    songInput.value = '';
    songInput.placeholder = '曲名で絞り込み（入力／タブ選択）';
    updateSongFilterClearBtn();
    document.getElementById('attended-filter-toggle').checked = false;
    applyFilters();
    document.getElementById('app').scrollTo({ top: 0, behavior: 'smooth' });
  });

  document.getElementById('attended-filter-toggle').addEventListener('change', applyFilters);
  // ★C2: 曲名フィルタの×クリアボタン
  const songFilterClearBtn = document.getElementById('song-filter-clear');
  if (songFilterClearBtn) {
    songFilterClearBtn.addEventListener('click', () => {
      document.getElementById('song-filter-input').value = '';
      updateSongFilterClearBtn();
      applyFilters();
    });
  }
  document.getElementById('song-filter-input').addEventListener('input', updateSongFilterClearBtn);
  updateSongFilterClearBtn();

  // ★C7: 並び順トグル
  const sortToggleBtn = document.getElementById('sort-toggle-btn');
  if (sortToggleBtn) {
    sortToggleBtn.addEventListener('click', () => {
      liveSortAsc = !liveSortAsc;
      sortToggleBtn.innerHTML = liveSortAsc ? '古い順 <i data-lucide="arrow-up-narrow-wide" class="w-3.5 h-3.5"></i>' : '新しい順 <i data-lucide="arrow-down-wide-narrow" class="w-3.5 h-3.5"></i>';
      lucide.createIcons();
      applyFilters();
    });
  }

  document.getElementById('song-search-input').addEventListener('input', () => {
    renderSongRanking();
    document.getElementById('show-setlist-btn').style.display = 'none';
  });
  document.getElementById('song-clear-btn').addEventListener('click', () => {
    document.getElementById('song-search-input').value = '';
    renderSongRanking();
    renderLiveCountChart();
    renderTotalLiveCategorySummary(); // 文言とチャートをリセット
    document.getElementById('show-setlist-btn').style.display = 'none';
  });

  document.getElementById('medley-toggle').addEventListener('change', () => {
      renderSongRanking();
      renderLiveCountChart();
      // メドレー切り替え時に、現在選択中の曲の演奏回数パネルも更新する
      const currentSong = document.getElementById('song-search-input').value;
      renderTotalLiveCategorySummary(currentSong);
  });

  document.getElementById('show-setlist-btn').addEventListener('click', () => {
    const songName = document.getElementById('song-search-input').value;
    if (songName) {
      const songInput = document.getElementById('song-filter-input');
      const isMedleyIncluded = document.getElementById('medley-toggle').checked;
      if (isMedleyIncluded) {
          songInput.value = `${songName}　※楽曲タブから選択`;
      } else {
          songInput.value = `${songName}(メドレー除外)　※楽曲タブから選択`;
      }
      switchToTab('search');
      applyFilters();
    }
  });

  document.getElementById('venue-search-input').addEventListener('input', renderVenueRanking);
  document.getElementById('venue-clear-btn').addEventListener('click', () => {
    document.getElementById('venue-search-input').value = '';
    selectedVenueInfo = null;
document.getElementById('venue-show-setlist-btn').style.display = 'none';
renderVenueRanking();
renderVenueLiveCountChart();
renderVenueCategorySummary();
});

  document.getElementById('venue-show-setlist-btn').addEventListener('click', () => {
    if (!selectedVenueInfo) return;
    if (selectedVenueInfo.type === 'venue') {
      const venueOnlyName = selectedVenueInfo.name.split(' (')[0];
      searchVenue(venueOnlyName);
    } else if (selectedVenueInfo.type === 'region') {
      searchRegion(selectedVenueInfo.name);
    }
  });

  document.querySelectorAll('.venue-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.venue-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      const isVenue = tab.dataset.venueTab === 'venue';
      document.getElementById('venue-ranking-container').style.display = isVenue ? 'block' : 'none';
      document.getElementById('region-ranking-container').style.display = isVenue ? 'none' : 'block';
    });
  });

  document.querySelectorAll('.tab-item').forEach(tab => {
    tab.addEventListener('click', e => { e.preventDefault(); switchToTab(tab.dataset.tab); });
  });

  setupSheetSwipe();

  [document.getElementById('modal-overlay'), document.getElementById('memo-modal'), document.getElementById('song-detail-modal')].forEach(modal => {
    if(modal) modal.addEventListener('click', e => { 
        if (e.target === e.currentTarget) {
            e.target.style.display = 'none'; 
            // ★追加: モーダルが閉じたら戻るボタンを再表示
            if (document.body.classList.contains('detail-view')) {
                const backBtn = document.getElementById('back-button-fixed');
                if (backBtn) backBtn.style.display = 'none';
            }
        }
    });
  });

  // ★追加: 投票ボタンを押した時の動作（ログイン状態で分岐）
  const patternVoteBtn = document.getElementById('pattern-vote-btn');
  if (patternVoteBtn) {
      patternVoteBtn.addEventListener('click', () => {
          if (userUserData.settings && userUserData.settings.syncId) {
              // ボタンを「データを準備中」の表示に変更して連打を防止
              const originalHtml = patternVoteBtn.innerHTML;
              patternVoteBtn.innerHTML = '<i class="animate-spin w-4 h-4 border-2 border-current border-t-transparent rounded-full inline-block align-middle mr-1"></i> データを準備中...';
              patternVoteBtn.classList.add('opacity-70');
              patternVoteBtn.style.pointerEvents = 'none';

              // ログイン済み：親画面の投票モーダルを開く（データロード開始）
              window.parent.postMessage({ type: 'openVoteModal' }, '*');

              // 親画面から「ロード完了」の合図を受け取ったらボタンを元の見た目に戻す
              const resetBtn = (e) => {
                  if (e.data.type === 'userDataUpdated') {
                      patternVoteBtn.innerHTML = originalHtml;
                      patternVoteBtn.classList.remove('opacity-70');
                      patternVoteBtn.style.pointerEvents = 'auto';
                      window.removeEventListener('message', resetBtn);
                  }
              };
              window.addEventListener('message', resetBtn);
          } else {
              // 未ログイン：記録タブへ遷移してログインを促す
              switchToTab('records');
          }
      });
  }

  ['tour-select', 'year-select', 'region-select'].forEach(id => {
      const el = document.getElementById(id);
      if(el) {
          el.addEventListener('change', (e) => {
              if(e.target.value) {
                  safeTrackEvent('select_content', {
                      content_type: 'filter_' + id.replace('-select', ''),
                      item_id: e.target.value
                  });
              }
          });
      }
  });

  // ★追加: 画面左側から右へスワイプで公演詳細から戻る機能
  let touchstartX = 0;
  let touchstartY = 0;
  let touchendX = 0;
  let touchendY = 0;
  
  const appElement = document.getElementById('app');
  if (appElement) {
      appElement.addEventListener('touchstart', (e) => {
          touchstartX = e.changedTouches[0].screenX;
          touchstartY = e.changedTouches[0].screenY;
      }, { passive: true });
      
      appElement.addEventListener('touchend', (e) => {
          touchendX = e.changedTouches[0].screenX;
          touchendY = e.changedTouches[0].screenY;
          handleSwipeToBack();
      }, { passive: true });
  }

  function handleSwipeToBack() {
      // 詳細画面が開いている時のみ発動
      if (!document.body.classList.contains('detail-view')) return;
      
      const swipeDistX = touchendX - touchstartX;
      const swipeDistY = touchendY - touchstartY;
      
      // 画面の左半分からスタートしたスワイプに限定（左端である必要はない）
      const isFromLeftHalf = touchstartX < (window.innerWidth / 2);
      
      // 右スワイプ（X方向への移動が50px以上）、かつ斜め・縦スクロール時の誤爆防止（Y方向への移動が50px未満）
      if (isFromLeftHalf && swipeDistX > 50 && Math.abs(swipeDistY) < 50) {
          hideDetailView();
      }
  }

  // --- Records Tab Listeners ---
  function selectUserSong(songName, skipScroll = false) {

    // 文言更新
    const labelEl = document.getElementById('user-stats-label');
    if (labelEl) labelEl.textContent = songName ? 'この曲を聴いた回数' : 'あなたの参戦回数';

    document.getElementById('record-song-search').value = songName;
    renderUserSongRanking();
    
    const allYearlyCounts = {};
    allLiveRecords.forEach(r => { if(r.year) allYearlyCounts[r.year] = (allYearlyCounts[r.year] || 0) + 1; });
    
    const userYearlyCounts = {};
    const catCounts = { pop: 0, rock: 0, aloha: 0, other: 0 };
    const attendedDates = Object.keys(userUserData.attendedLives || {});
    const isMedleyIncluded = document.getElementById('user-medley-toggle').checked;
    
    let totalHitCount = 0; // 追加：聴いた回数の合計

    allLiveRecords.forEach(rec => {
      if (attendedDates.includes(rec.date)) {
          let isMatch = true;
          if (songName) {
            let count = 0;
            let inMedley = false;
            rec.setlist.forEach(s => {
              if (s === '__MEDLEY_START__') { inMedley = true; return; }
              if (s === '__MEDLEY_END__') { inMedley = false; return; }
              if (!isMedleyIncluded && inMedley) return;
              const clean = s.replace(/_アンコール/g, '').replace(/#\d+$/g, '').trim();
              if (clean === songName) count++;
            });
            if (count === 0) {
                isMatch = false;
            } else {
                totalHitCount += count; // 追加：回数を加算
            }
          }

          if (isMatch) {
            userYearlyCounts[rec.year] = (userYearlyCounts[rec.year] || 0) + 1;
            const shortName = (rec.shortTourName || '').toLowerCase();
            if (shortName.includes('llp')) catCounts.pop++;
            else if (shortName.includes('llr')) catCounts.rock++;
            else if (shortName.includes('lla')) catCounts.aloha++;
            else catCounts.other++;
          }
      }
    });

    // 追加：数字の更新処理
    if (songName) {
        document.getElementById('user-total-attended').textContent = totalHitCount;
    } else {
        // 曲が選択されていない場合は参戦公演数（元々のロジックと同じ数字）に戻す
        document.getElementById('user-total-attended').textContent = attendedDates.length;
    }

    document.getElementById('user-category-counts').innerHTML = `
        <div class="grid grid-cols-2 gap-x-2 gap-y-1 text-base">
            <p class="text-pop truncate">・Pop: ${catCounts.pop}</p>
            <p class="text-aloha truncate">・Aloha: ${catCounts.aloha}</p>
            <p class="text-rock truncate">・Rock: ${catCounts.rock}</p>
            <p class="text-event truncate">・Event: ${catCounts.other}</p>
        </div>
    `;

    renderUserCharts(allYearlyCounts, userYearlyCounts, catCounts, songName);
    document.getElementById('user-show-setlist-btn').style.display = 'inline-block';
    
    if (!skipScroll) {
        document.getElementById('app').scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  document.getElementById('record-song-clear-btn').addEventListener('click', () => {
      document.getElementById('record-song-search').value = '';
      renderUserSongRanking();
      renderRecordsTab(); 
      document.getElementById('user-show-setlist-btn').style.display = 'none';
  });

  document.getElementById('user-medley-toggle').addEventListener('change', () => {
      const songName = document.getElementById('record-song-search').value;
      if (songName) {
          selectUserSong(songName, true); 
      } else {
          renderUserSongRanking();
      }
  });

  document.getElementById('user-show-setlist-btn').addEventListener('click', () => {
      const songName = document.getElementById('record-song-search').value;
      if (!songName) return;
      
      const songInput = document.getElementById('song-filter-input');
      const isMedleyIncluded = document.getElementById('user-medley-toggle').checked;
      
      document.getElementById('medley-toggle').checked = isMedleyIncluded;

      if (isMedleyIncluded) {
            songInput.value = `${songName}　※楽曲タブから選択`;
      } else {
            songInput.value = `${songName}(メドレー除外)　※楽曲タブから選択`;
      }
      
      document.getElementById('attended-filter-toggle').checked = true;
      
      switchToTab('search');
      applyFilters();
  });

  window.selectUserSong = selectUserSong;
}

function handleError(error) {
  console.error("API Error:", error);
  safeTrackEvent('exception', {
      description: error.message,
      fatal: true
  });
  document.getElementById('live-list-container').innerHTML = `<p class="text-center text-red-500 py-8 text-sm">データ読み込み中にエラーが発生しました。<br>(${error.message})</p>`;
  
  if (appInitializedResolver) appInitializedResolver();
}

// -----------------------------------------------------------
// History Tab
// -----------------------------------------------------------

function renderHistoryTab() {
    const tbody = document.getElementById('timeline-body');
    if (!tbody) return;
    tbody.innerHTML = '';

    if (!historyData || historyData.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" class="text-center py-8 text-gray-400 text-xs">データ読込中...<br>表示されない場合はリロードしてください</td></tr>';
        return;
    }

    const eventsMap = {}; 
    historyData.forEach(row => {
        if (!row.date) return;
        const d = new Date(row.date);
        const key = `${d.getFullYear()}-${d.getMonth() + 1}`;
        if (!eventsMap[key]) eventsMap[key] = { lives: new Set(), singles: [], albums: [] };
        
        if (row.type) {
            if (row.type === 'live') eventsMap[key].lives.add(formatTourName(row.title));
            if (row.type === 'single') eventsMap[key].singles.push(row.title);
            if (row.type === 'album') eventsMap[key].albums.push(row.title);
        }
        else {
            if (row.live) eventsMap[key].lives.add(formatTourName(row.live));
            if (row.single) eventsMap[key].singles.push(row.single);
            if (row.album) eventsMap[key].albums.push(row.album);
        }
    });

    let current = new Date(1996, 7, 1);
    const end = new Date(); 
    let prevYear = -1;

    while (current <= end) {
        const y = current.getFullYear();
        const m = current.getMonth() + 1;
        const key = `${y}-${m}`;
        
        let age = y - AIKO_BIRTH.getFullYear();
        if (m < (AIKO_BIRTH.getMonth() + 1)) age--;
        
        let liveHtml = '';
        let cdHtml = '';
        
        if (eventsMap[key]) {
            eventsMap[key].lives.forEach(liveName => { 
                const safeName = liveName.replace(/'/g, "\\'");
                liveHtml += `<div class="event-chip chip-live" onclick="findAndShowLive('${y}/${m}/01', '${safeName}')">${liveName}</div>`; 
            });
            eventsMap[key].singles.forEach(s => { cdHtml += `<div class="event-chip chip-single">S: ${s}</div>`; });
            eventsMap[key].albums.forEach(a => { cdHtml += `<div class="event-chip chip-album">Al: ${a}</div>`; });
        }

        const yearDisplay = (y !== prevYear) ? `<span class="text-xs font-bold block text-gray-500">${y}</span>` : '';
        prevYear = y;

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td class="text-center text-gray-400 font-mono border-r border-gray-100">
                ${yearDisplay}
                <span class="text-[10px] text-gray-300">${m}月</span>
            </td>
            <td class="text-center font-bold text-aiko-red border-r border-gray-100">${age >= 0 ? age : ''}</td>
            <td class="pl-1">${liveHtml}</td>
            <td class="pl-1">${cdHtml}</td>
        `;
        tbody.appendChild(tr);
        current.setMonth(current.getMonth() + 1);
    }
}

window.findAndShowLive = function(dateStr, tourName) {
    document.getElementById('search-input').value = tourName;
    document.getElementById('tour-select').value = '';
    document.getElementById('year-select').value = '';
    document.getElementById('region-select').value = '';
    document.getElementById('song-filter-input').value = '';
    switchToTab('search');
    applyFilters();
}

// ★追加: ツアー名と曲名で絞り込んだ状態で公演タブへ遷移する関数
window.searchByTourAndSong = function(tourName, songName) {
    document.getElementById('tour-select').value = '';
    document.getElementById('year-select').value = '';
    document.getElementById('region-select').value = '';
    document.getElementById('attended-filter-toggle').checked = false;
    
    document.getElementById('search-input').value = tourName;
    
    const isMedleyIncluded = document.getElementById('medley-toggle').checked;
    const songInput = document.getElementById('song-filter-input');
    
    // ★修正: コピペ時の変換を防ぐため、全角スペースをプログラム用の記号（\u3000）で指定して確実に入れる！
    if (isMedleyIncluded) {
        songInput.value = songName + '\u3000※楽曲タブから選択';
    } else {
        songInput.value = songName + '(メドレー除外)\u3000※楽曲タブから選択';
    }
    
    switchToTab('search');
    applyFilters();
}

// -----------------------------------------------------------
// Daily Events & Anniversary Logic
// -----------------------------------------------------------

function checkTodayEvents(isFullCheck = false) {
    const now = new Date(new Date().toLocaleString("en-US", {timeZone: "Asia/Tokyo"}));
    const todayMonth = now.getMonth() + 1;
    const todayDate = now.getDate();
    const currentYear = now.getFullYear();

    const todayKey = `${currentYear}-${todayMonth}-${todayDate}`;
    const lastGreetingDate = localStorage.getItem('lldb_last_greeting_date');

    console.log(`Check Events: ${todayKey} (Last greeted: ${lastGreetingDate})`);

    if (lastGreetingDate === todayKey) {
        console.log("Today's greeting already done. Skip.");
        return;
    }

    anniversaryQueue = [];
    const isSameDate = (val) => {
        if (!val) return false;
        
        const dateObj = new Date(val);
        if (isNaN(dateObj.getTime())) return false;
        const jstObj = new Date(dateObj.toLocaleString("en-US", {timeZone: "Asia/Tokyo"}));
        const m = jstObj.getMonth() + 1;
        const d = jstObj.getDate();
        return m === todayMonth && d === todayDate;
    };
    
    // CD(発売日)を先に追加する
    if (typeof listData !== 'undefined' && Array.isArray(listData)) {
        listData.forEach(item => {
            if (isSameDate(item.releaseDate)) {
                anniversaryQueue.push({ type: 'cd', data: item });
            }
        });
    }
    
    // ライブを後に追加する
    allLiveRecords.forEach(rec => {
        if (isSameDate(rec.date)) {
            anniversaryQueue.push({ type: 'live', data: rec });
        }
    });
    
    console.log(`Hits: ${anniversaryQueue.length}`);

    if (anniversaryQueue.length > 0) {
        processNextAnniversary();
    }
    // 表示するものがある・ないに関わらず、Step2（全データ）のチェックが完了したら
    // 「今日の分は完璧にチェック済み」として記録する
    if (isFullCheck) {
        localStorage.setItem('lldb_last_greeting_date', todayKey);
    }
}

function processNextAnniversary() {
    if (anniversaryQueue.length === 0) return;
    
    if (document.getElementById('modal-overlay').style.display === 'flex') return;
    
    showAnniversaryModal([...anniversaryQueue]);
    
    anniversaryQueue = [];
}

function showAnniversaryModal(events) {
    const contentDiv = document.getElementById('modal-body');
    if (!contentDiv) return;

    let html = '';
    const nowYear = new Date().getFullYear();
    const birth = new Date(1975, 10, 22); 

    if (!Array.isArray(events)) {
        events = [events];
    }

    events.forEach(event => {
        html += '<div class="mb-8 last:mb-0 border-b border-dashed border-gray-200 pb-8 last:border-0 last:pb-0">';

        if (event.type === 'live') {
            const rec = event.data;
            const recYear = new Date(rec.date).getFullYear();
            const yearsAgo = nowYear - recYear;
            const yearsAgoText = yearsAgo > 0 ? `${yearsAgo}年前の` : '';
            
            const shortName = (rec.shortTourName || '').toLowerCase();
    let labelType = 'other', labelText = 'Event';
    if (shortName.includes('llp')) { labelType = 'pop'; labelText = 'POP'; }
    else if (shortName.includes('llr')) { labelType = 'rock'; labelText = 'ROCK'; }
    else if (shortName.includes('lla')) { labelType = 'aloha'; labelText = 'ALOHA'; }

            html += `
                <h2 class="font-bold text-center text-xl mb-4 text-aiko-pink">🎉 ${yearsAgoText}今日は何の日？</h2>
                <div class="card-base live-card cursor-pointer shadow-md" onclick="closeModal(); showLiveDetail(allLiveRecords.find(r => r.date === '${rec.date}' && r.tourName === '${rec.tourName.replace(/'/g, "\\'")}' ))">
                    <div class="live-card-label ${labelType}">${labelText}</div>
                    <p class="text-gray-500 font-medium text-xs">${rec.date} (${rec.dayOfWeek})</p>
                    <p class="font-bold mt-1 text-gray-800 text-lg leading-tight">${rec.tourName}</p>
                    <p class="text-gray-600 text-sm mt-1">${venueDisplayHtml(rec)}</p>
                    <p class="mt-2 font-semibold text-aiko-pink text-sm">セットリスト: ${rec.songCount}曲</p>
                </div>
                <p class="text-center text-gray-400 text-xs mt-2">👆 タップで詳細へ</p>
            `;
        } else if (event.type === 'cd') {
            const item = event.data;
            
            let releaseDateObj = new Date(item.releaseDate);
            if (isNaN(releaseDateObj.getTime())) {
                 const parts = String(item.releaseDate).split('/');
                 if (parts.length === 3) {
                     releaseDateObj = new Date(parts[0], parts[1] - 1, parts[2]);
                 } else {
                     releaseDateObj = new Date();
                 }
            }
            
            const rYear = releaseDateObj.getFullYear();
            const rMonth = releaseDateObj.getMonth() + 1;
            const rDay = releaseDateObj.getDate();
            
            const yearsAgo = nowYear - rYear;
            const yearsAgoText = yearsAgo > 0 ? `${yearsAgo}年前の` : '';
            
            let ageY = rYear - birth.getFullYear();
            let ageM = rMonth - (birth.getMonth() + 1);
            let ageD = rDay - birth.getDate();
            
            if (ageD < 0) {
                ageM--;
                const prevMonthLastDay = new Date(rYear, rMonth - 1, 0).getDate();
                ageD += prevMonthLastDay;
            }
            if (ageM < 0) {
                ageY--;
                ageM += 12;
            }

            const d1 = new Date(birth.getFullYear(), birth.getMonth(), birth.getDate(), 12, 0, 0);
            const d2 = new Date(rYear, rMonth - 1, rDay, 12, 0, 0);
            const diffTime = Math.abs(d2 - d1);
            const totalDays = Math.floor(diffTime / (1000 * 60 * 60 * 24)); 
            
            let validImages = [];
            if (item.img1 && !item.img1.includes('No%20Image')) validImages.push(item.img1);
            if (item.img2 && !item.img2.includes('No%20Image')) validImages.push(item.img2);
            
            let imagesHtml = '';
            if (validImages.length === 0) {
                imagesHtml = `<img src="https://placehold.jp/150x150.png?text=No%20Image" class="w-[45%] rounded-lg shadow-sm border border-gray-100 object-cover aspect-square" referrerpolicy="no-referrer">`;
            } else if (validImages.length === 1) {
                imagesHtml = `<img src="${validImages[0]}" class="w-[45%] rounded-lg shadow-sm border border-gray-100 object-cover aspect-square" referrerpolicy="no-referrer" onerror="this.src='https://placehold.jp/150x150.png?text=No%20Image'">`;
            } else {
                imagesHtml = `
                        <img src="${validImages[0]}" class="w-[45%] rounded-lg shadow-sm border border-gray-100 object-cover aspect-square" referrerpolicy="no-referrer" onerror="this.src='https://placehold.jp/150x150.png?text=No%20Image'">
                        <img src="${validImages[1]}" class="w-[45%] rounded-lg shadow-sm border border-gray-100 object-cover aspect-square" referrerpolicy="no-referrer" onerror="this.style.display='none'">`;
            }

            html += `
                <h2 class="font-bold text-center text-xl mb-4 text-aiko-pink">🎂 ${yearsAgoText}今日は何の日？</h2>
                <div class="card-base bg-white p-5 shadow-md rounded-2xl">
                    <div class="flex justify-between items-center mb-4">
                        <span class="border border-gray-300 px-2 py-0.5 rounded text-[10px] font-bold text-gray-500 uppercase tracking-wider bg-white">${item.type}</span>
                        <span class="text-xs text-gray-400 font-mono tracking-widest">${rYear}.${rMonth}.${rDay}</span>
                    </div>
                    <h3 class="text-center font-bold text-gray-800 text-xl mb-5 leading-tight">${item.title}</h3>
                    <div class="flex justify-center gap-3 mb-6">
                        ${imagesHtml}
                    </div>
                    <div class="rounded-xl p-3 mb-5 flex justify-between items-center" style="background-color:${THEME_COLORS.SUCCESS_LIGHT}">
                        <span class="text-xs font-bold" style="color:${THEME_COLORS.SUCCESS}">当時のaiko</span>
                        <div class="text-right">
                            <div class="text-sm font-bold" style="color:${THEME_COLORS.SUCCESS}">
                                ${ageY}歳${ageM}カ月${ageD}日
                            </div>
                            <div class="text-[10px] text-gray-400 font-mono">
                                (${totalDays.toLocaleString()}日)
                            </div>
                        </div>
                    </div>
                    <div class="text-left">
                        <p class="text-[10px] text-gray-400 mb-1 flex items-center gap-1 font-bold">
                            <i data-lucide="music" class="w-3 h-3"></i> 収録曲
                        </p>
                        <div class="border border-dashed border-gray-200 rounded-xl p-3 bg-gray-50 text-sm text-gray-700 leading-relaxed">
                            ${item.tracks ? item.tracks : '収録曲情報なし'}
                        </div>
                    </div>
                </div>
            `;
        }
        
        html += '</div>'; 
    });

    contentDiv.innerHTML = html;
    liftModal(document.getElementById('modal-overlay')); document.getElementById('modal-overlay').style.display = 'flex';
    if(typeof lucide !== 'undefined') lucide.createIcons();
}

// -----------------------------------------------------------
// Confetti Animation
// -----------------------------------------------------------

function startConfetti() {
  const canvas = document.getElementById('confetti-canvas');
  const ctx = canvas.getContext('2d');
  let width = window.innerWidth;
  let height = window.innerHeight;
  canvas.width = width;
  canvas.height = height;

  const particles = [];
  // 改修: 色定義を使用
  const colors = [
      THEME_COLORS.ALOHA, 
      '#C0C0C0', 
      '#E5E4E2', 
      '#DAA520', 
      THEME_COLORS.PINK, 
      THEME_COLORS.POP, 
      '#FFA500'
  ]; 
  
  class ExplosionParticle {
    constructor() {
      const menuRect = document.getElementById('tour-select')?.getBoundingClientRect();
      const originX = menuRect ? (menuRect.left + menuRect.width / 2) : (width / 2);
      const originY = menuRect ? (menuRect.top + menuRect.height / 2) : (height / 2);

      this.x = originX;
      this.y = originY;
      
      this.color = colors[Math.floor(Math.random() * colors.length)];
      this.w = Math.random() * 8 + 4;
      this.h = Math.random() * 4 + 2; 
      
      const angle = Math.random() * Math.PI * 2;
      const velocity = Math.random() * 18 + 10; 
      this.vx = Math.cos(angle) * velocity;
      this.vy = Math.sin(angle) * velocity - 8; 
      
      this.gravity = 0.4;
      this.friction = 0.92; 
      this.rotation = Math.random() * 360;
      this.rotationSpeed = (Math.random() - 0.5) * 20;
      this.alpha = 1;
    }
    update() {
      this.vy += this.gravity;
      this.vx *= this.friction;
      this.vy *= this.friction;
      this.x += this.vx;
      this.y += this.vy;
      this.rotation += this.rotationSpeed;
      if (this.y > height + 20) this.alpha -= 0.05; 
    }
    draw(ctx) {
      if (this.alpha <= 0) return;
      ctx.save();
      ctx.translate(this.x, this.y);
      ctx.rotate(this.rotation * Math.PI / 180);
      ctx.globalAlpha = this.alpha;
      ctx.fillStyle = this.color;
      ctx.fillRect(-this.w/2, -this.h/2, this.w, this.h);
      ctx.restore();
    }
  }

  class CannonParticle {
    constructor() {
      this.x = Math.random() * width; 
      this.y = - (Math.random() * 300 + 100); 
      
      this.color = colors[Math.floor(Math.random() * colors.length)];
      this.w = Math.random() * 8 + 4; 
      this.h = Math.random() * 60 + 30; 
      this.vy = Math.random() * 5 + 5; 
      this.vx = (Math.random() - 0.5) * 10; 
      this.gravity = 0.2; 
      this.friction = 0.94; 
      this.angle = Math.random() * 360;
      this.angleSpeed = (Math.random() - 0.5) * 15;
      this.flip = 0;
      this.flipSpeed = Math.random() * 0.2 + 0.05;
    }
    update() {
      this.vy += this.gravity;
      this.vx *= this.friction;
      this.x += this.vx;
      this.y += this.vy;
      if (this.vy > 6) this.vy *= 0.95; 
      this.angle += this.angleSpeed;
      this.flip += this.flipSpeed;
    }
    draw(ctx) {
      if (this.y > height + 100 && this.vy > 0) return;
      
      ctx.save();
      ctx.translate(this.x, this.y);
      ctx.rotate(this.angle * Math.PI / 180);
      const scaleY = Math.cos(this.flip); 
      ctx.scale(1, scaleY);
      ctx.fillStyle = this.color;
      ctx.fillRect(-this.w/2, -this.h/2, this.w, this.h);
      ctx.restore();
    }
  }

  for (let i = 0; i < 200; i++) {
    particles.push(new ExplosionParticle());
  }

  setTimeout(() => {
      for (let i = 0; i < 100; i++) {
        particles.push(new CannonParticle());
      }
  }, 350); 

  function animate() {
    ctx.clearRect(0, 0, width, height);
    let activeParticles = 0;
    
    particles.forEach(p => {
      p.update();
      p.draw(ctx);
      if (p.alpha > 0 && (p.y < height + 100 || (p.vy && p.vy < 0))) {
          activeParticles++;
      }
    });
    
    if (activeParticles > 0) {
      requestAnimationFrame(animate);
    } else {
      ctx.clearRect(0, 0, width, height);
    }
  }
    
  animate();
    
  const resizeHandler = () => {
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = width;
    canvas.height = height;
  };
  window.addEventListener('resize', resizeHandler);
}

// -----------------------------------------------------------
// Miscellaneous & Random Triggers
// -----------------------------------------------------------

function setupRandomTriggers() {
  function createDoubleTapHandler(callback) {
    let tapCount = 0;
    let timer = null;
    let lastTouchX = 0;
    let lastTouchY = 0;

    const reset = () => {
        tapCount = 0;
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
    };

    const handler = (e) => {
        if (e.type === 'touchstart') {
            lastTouchX = e.changedTouches[0].screenX;
            lastTouchY = e.changedTouches[0].screenY;
            return;
        }

        if (e.type === 'touchend') {
            const touch = e.changedTouches[0];
            if (Math.abs(touch.screenX - lastTouchX) > 10 || Math.abs(touch.screenY - lastTouchY) > 10) {
                reset();
                return;
            }
        }

        tapCount++;
        
        if (tapCount === 1) {
            timer = setTimeout(reset, 350); 
        } else if (tapCount === 2) {
            e.preventDefault();
            reset();
            
            const target = e.currentTarget;
            target.classList.remove('tap-highlight');
            void target.offsetWidth;
            target.classList.add('tap-highlight');
            
            callback();
        }
    };

    return {
        touchstart: handler,
        touchend: handler,
        dblclick: (e) => {
            e.preventDefault();
            callback();
        }
    };
  }

  const omikujiArea = document.getElementById('omikuji-trigger-area');
  if (omikujiArea) {
    const handlers = createDoubleTapHandler(() => { 
        safeTrackEvent('select_content', { content_type: 'random_trigger', item_id: 'omikuji_double_tap' });
        playOmikuji(); 
    });
    omikujiArea.addEventListener('touchstart', handlers.touchstart, {passive: false});
    omikujiArea.addEventListener('touchend', handlers.touchend, {passive: false});
    omikujiArea.addEventListener('dblclick', handlers.dblclick);
  }

  const songHeader = document.getElementById('song-ranking-header');
  if (songHeader) {
    const handlers = createDoubleTapHandler(() => {
        safeTrackEvent('select_content', { content_type: 'random_trigger', item_id: 'song_ranking_double_tap' });
        const icon = document.getElementById('song-ranking-icon');
        if (icon) {
            icon.classList.remove('spin-once');
            void icon.offsetWidth; 
            icon.classList.add('spin-once');
        }
        const songs = Object.keys(songStats);
        if (songs.length === 0) return;
        const randomSong = songs[Math.floor(Math.random() * songs.length)];
        setTimeout(() => {
            selectSong(randomSong);
            document.getElementById('app').scrollTo({ top: 0, behavior: 'smooth' });
        }, 600);
    });
    
    songHeader.addEventListener('touchstart', handlers.touchstart, {passive: false});
    songHeader.addEventListener('touchend', handlers.touchend, {passive: false});
    songHeader.addEventListener('dblclick', handlers.dblclick);
  }

  // 追加：記録タブのランダム選曲
  const userSongHeader = document.getElementById('user-song-ranking-header');
  if (userSongHeader) {
    const handlers = createDoubleTapHandler(() => {
        safeTrackEvent('select_content', { content_type: 'random_trigger', item_id: 'user_song_ranking_double_tap' });
        
        const icon = document.getElementById('user-song-ranking-icon');
        if (icon) {
            icon.classList.remove('spin-once');
            void icon.offsetWidth;
            icon.classList.add('spin-once');
        }

        // 表示中のランキング（聴いた曲リスト）からランダムに選ぶ
        const stats = window.currentUserSongStats || {};
        const songs = Object.keys(stats);
        
        if (songs.length === 0) return;
        
        const randomSong = songs[Math.floor(Math.random() * songs.length)];
        
        setTimeout(() => {
            selectUserSong(randomSong);
        }, 600);
    });
    
    userSongHeader.addEventListener('touchstart', handlers.touchstart, {passive: false});
    userSongHeader.addEventListener('touchend', handlers.touchend, {passive: false});
    userSongHeader.addEventListener('dblclick', handlers.dblclick);
  }

  ['venue-tab-header', 'region-tab-header'].forEach(id => {
      const el = document.getElementById(id);
      if(el) {
          const handlers = createDoubleTapHandler(() => {
              if(!el.classList.contains('active')) return;
              safeTrackEvent('select_content', { content_type: 'random_trigger', item_id: id + '_double_tap' });

              if(id === 'venue-tab-header') {
                  const venues = [];
                  allLiveRecords.forEach(rec => {
                        const v = rec.region === 'オンライン' ? 'オンライン' : `${rec.venue} (${rec.region})`;
                        if (!venues.includes(v)) venues.push(v);
                  });
                  if(venues.length > 0) {
                      const randomVenue = venues[Math.floor(Math.random() * venues.length)];
                      selectVenue(randomVenue);
                  }
              } else {
                  const regions = [];
                  allLiveRecords.forEach(rec => {
                      if (rec.region && !regions.includes(rec.region)) regions.push(rec.region);
                  });
                  if(regions.length > 0) {
                      const randomRegion = regions[Math.floor(Math.random() * regions.length)];
                      selectRegion(randomRegion);
                  }
              }
          });
          el.addEventListener('touchstart', handlers.touchstart, {passive: false});
          el.addEventListener('touchend', handlers.touchend, {passive: false});
          el.addEventListener('dblclick', handlers.dblclick);
      }
  });
}

function playOmikuji() {
    const icon = document.getElementById('omikuji-icon');
    icon.classList.remove('spin-once');
    void icon.offsetWidth; 
    icon.classList.add('spin-once');

    const randomLive = allLiveRecords[Math.floor(Math.random() * allLiveRecords.length)];
    setTimeout(() => {
        showOmikujiResult(randomLive);
    }, 600);
}

function showOmikujiResult(rec) {
    safeTrackEvent('earn_virtual_currency', { 
        virtual_currency_name: 'omikuji', 
        value: 1, 
        item_name: rec.tourName 
    });

    const tourNameLower = rec.tourName.toLowerCase();
    let labelType = 'other', labelText = 'Event';
    if (tourNameLower.includes('love like pop')) { labelType = 'pop'; labelText = 'POP'; }
    else if (tourNameLower.includes('love like rock')) { labelType = 'rock'; labelText = 'ROCK'; }
    else if (tourNameLower.includes('love like aloha')) { labelType = 'aloha'; labelText = 'ALOHA'; }

    document.getElementById('modal-body').innerHTML = `
        <h2 class="font-bold text-center text-xl mb-4 text-aiko-pink">今日のラッキーセトリ🤞</h2>
        <div class="card-base live-card cursor-pointer shadow-md" onclick="closeModal(); showLiveDetail(allLiveRecords.find(r => r.date === '${rec.date}' && r.tourName === '${rec.tourName}' ))">
        <div class="live-card-label ${labelType}">${labelText}</div>
        <p class="text-gray-500 font-medium text-xs">${rec.date} (${rec.dayOfWeek})</p>
        <p class="font-bold mt-1 text-gray-800 text-lg leading-tight">${rec.tourName}</p>
        <p class="text-gray-600 text-sm mt-1">${venueDisplayHtml(rec)}</p>
        <p class="mt-2 font-semibold text-aiko-pink text-sm">セットリスト: ${rec.songCount}曲</p>
      </div>
      <p class="text-center text-gray-400 text-xs mt-2">👆 タップで詳細へ</p>
    `;
    liftModal(document.getElementById('modal-overlay')); document.getElementById('modal-overlay').style.display = 'flex';
}

function checkOrientation() {
  if ('ontouchend' in document && window.innerWidth > window.innerHeight) {
    document.body.classList.add('landscape');
  } else {
    document.body.classList.remove('landscape');
  }
}

function closeModal() {
  document.getElementById('modal-overlay').style.display = 'none';
  if (anniversaryQueue.length > 0) {
      setTimeout(processNextAnniversary, 300);
  }
}

// -----------------------------------------------------------
// External Communication
// -----------------------------------------------------------

function safeTrackEvent(eventName, params) {
  try {
    if (typeof gtag === 'function') {
      gtag('event', eventName, params);
    }
  } catch (e) {
    console.warn('GA4 Tracking Error:', e);
  }
}

window.addEventListener('message', (event) => {
  if (event.data.type === 'userDataUpdated') {
    userUserData = event.data.data;
    
    // 履歴タブを開いている場合は再描画してメッセージを消す
    const activeTab = document.querySelector('.tab-item.active');
    if (activeTab && activeTab.dataset.tab === 'records') {
        if (typeof renderRecordsTab === 'function') renderRecordsTab();
    }

    if (!document.body.classList.contains('detail-view')) {
        applyFilters();
    } else if (currentDisplayingRecord) {
        const modal = document.getElementById('memo-modal');
        if (modal && modal.style.display === 'none') {
            showLiveDetail(currentDisplayingRecord);
        }
    }
  }

  if (event.data.type === 'openRoute') {
    openRoute(event.data.route);
  }

  if (event.data.type === 'showAnniversary') {
    const events = computeAnniversaries();
    if (events.length > 0) {
      showAnniversaryModal(events);
    } else {
      document.getElementById('modal-body').innerHTML = '<h2 class="font-bold text-center text-xl mb-4 text-aiko-pink">🎉 今日は何の日？</h2><p class="text-center text-sm text-gray-600">今日は記念日がなかったよ。<br>また明日、覗いてみてね。</p>';
      liftModal(document.getElementById('modal-overlay')); document.getElementById('modal-overlay').style.display = 'flex';
    }
  }

  if (event.data.type === 'execLiveSearch') {
    if (typeof window.findAndShowLive === 'function') {
      window.findAndShowLive('', event.data.tourName);
    }
  }

  if (event.data.type === 'forceUpdateData') {
     console.log("Received update command from Hub. New Version:", event.data.newVersion);
     fetchAndHotSwap();
  }
});

async function fetchAndHotSwap() {
  try {
    const cfUrl = "https://lldb.noki-dochibi.workers.dev/";
    const response = await fetch(cfUrl);
    if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
    const data = await response.json();

    if (data.status !== 'error') {
      saveToCache(data);
      initializeApp(data);
      
      console.log("Data hot-swapped to latest.");
    }
  } catch (e) {
    console.error("Hot swap failed:", e);
  }
}

// -----------------------------------------------------------
// My LLDB Actions
// -----------------------------------------------------------

function openMyLLDBInfo() {
    const html = `
        <h2 class="font-bold text-center text-xl mb-4 text-aiko-pink">My LLDB とは？</h2>
        <div class="text-sm text-gray-600 leading-relaxed space-y-3">
            <p>あなたが参戦したライブや、思い出の公演を記録できる機能です。</p>
            <div class="bg-green-50 p-3 rounded-lg border border-green-100">
                <p class="font-bold text-green-800 mb-1">✅ 参戦記録</p>
                <p class="text-xs">公演詳細ページの「参戦しました！」をONにすると記録されます。</p>
            </div>
            <div class="bg-blue-50 p-3 rounded-lg border border-blue-100">
                <p class="font-bold text-blue-800 mb-1">📝 メモ・リンク</p>
                <p class="text-xs">当時の思い出や、SNSの投稿リンクなどを公演ごとに保存できます。</p>
            </div>
            <p class="text-xs text-gray-400 mt-4">※記録は現在お使いのブラウザに保存されます。</p>
        </div>
    `;
    document.getElementById('modal-body').innerHTML = html;
    liftModal(document.getElementById('modal-overlay')); document.getElementById('modal-overlay').style.display = 'flex';
}

function toggleAttendance(isChecked) {
    if (!userUserData.settings || !userUserData.settings.syncId) {
        document.getElementById('detail-attendance-toggle').checked = !isChecked;
        
        if(confirm('参戦記録をつけるには「My LLDB」の設定が必要です。\n設定画面を開きますか？')) {
            window.parent.postMessage({ type: 'openMyLLDB' }, '*');
        }
        return;
    }

    if (!currentDisplayingRecord) return;
    const dateId = currentDisplayingRecord.date;

    const currentData = (userUserData.attendedLives && userUserData.attendedLives[dateId]) || {};
    
    window.parent.postMessage({
        type: 'updateUserLiveRecord',
        id: dateId,
        attended: isChecked,
        memo: currentData.memo || '',
        link: currentData.link || ''
    }, '*');
    
    if(!userUserData.attendedLives) userUserData.attendedLives = {};
    if(!userUserData.attendedLives[dateId]) userUserData.attendedLives[dateId] = {};
    
    if(isChecked) {
    } else {
        delete userUserData.attendedLives[dateId];
    }
    showLiveDetail(currentDisplayingRecord);
}

function openMemoModal() {
    if (!currentDisplayingRecord) return;
    const dateId = currentDisplayingRecord.date;
    const data = (userUserData.attendedLives && userUserData.attendedLives[dateId]) || {};
    
    document.getElementById('memo-textarea').value = data.memo || '';
    
    liftModal(document.getElementById('memo-modal')); document.getElementById('memo-modal').style.display = 'flex';

    // ★追加: 戻るボタンを非表示
    const backBtn = document.getElementById('back-button-fixed');
    if (backBtn) backBtn.style.display = 'none';
}

function closeMemoModal() {
    document.getElementById('memo-modal').style.display = 'none';

    // ★追加: 戻るボタンを再表示
    if (document.body.classList.contains('detail-view')) {
        const backBtn = document.getElementById('back-button-fixed');
        if (backBtn) backBtn.style.display = 'none';
    }
}

function saveMemo() {
    if (!currentDisplayingRecord) return;
    const dateId = currentDisplayingRecord.date;
    
    const memoVal = document.getElementById('memo-textarea').value;
    
    if(!userUserData.attendedLives) userUserData.attendedLives = {};
    if(!userUserData.attendedLives[dateId]) userUserData.attendedLives[dateId] = {};
    userUserData.attendedLives[dateId].memo = memoVal;
    userUserData.attendedLives[dateId].link = ''; 

    window.parent.postMessage({
        type: 'updateUserLiveRecord',
        id: dateId,
        attended: true,
        memo: memoVal,
        link: '' 
    }, '*');
    
    closeMemoModal();
    setTimeout(() => showLiveDetail(currentDisplayingRecord), 100);
}

function deleteMemo() {
    if(!confirm('メモを削除しますか？')) return;
    document.getElementById('memo-textarea').value = '';
    saveMemo();
}

// -----------------------------------------------------------
// Song Detail Modal (セトリ内の曲名タップ時)
// -----------------------------------------------------------

function openSongDetailModal(songName) {
    if (!currentDisplayingRecord) return;
    
    const currentTourName = currentDisplayingRecord.tourName;
    const currentTourShort = currentDisplayingRecord.shortTourName || currentTourName;
    const currentDate = new Date(currentDisplayingRecord.date);
    const currentYear = parseInt(currentDisplayingRecord.year);
    
    let previousRecord = null;
    let prevYear = null;
    
    // 日付の新しい順にソートして検索
    const sortedRecords = [...allLiveRecords].sort((a, b) => new Date(b.date) - new Date(a.date));
    
    for (let rec of sortedRecords) {
        // 現在のレコードより過去であること、かつツアー名が異なること
        if (new Date(rec.date) < currentDate && rec.tourName !== currentTourName) {
            let isPlayed = false;
            for (let s of rec.setlist) {
                if (s === '__MEDLEY_START__' || s === '__MEDLEY_END__') continue;
                const clean = s.replace(/_アンコール/g, '').replace(/#\d+$/g, '').trim();
                if (clean === songName) {
                    isPlayed = true;
                    break;
                }
            }
            if (isPlayed) {
                previousRecord = rec;
                prevYear = parseInt(rec.year);
                break;
            }
        }
    }
    
    let messageHtml = '';
    if (previousRecord) {
        const prevTour = previousRecord.shortTourName || previousRecord.tourName;
        const diffYear = currentYear - prevYear;
        
        if (diffYear > 0) {
            messageHtml = `<div class="text-center"><span class="font-bold text-gray-800">${currentTourShort}</span>での演奏は、<br><span class="font-bold text-gray-800">${prevYear}年</span>の<span class="font-bold text-gray-800">${prevTour}</span>以来<span class="font-bold text-aiko-red text-base ml-1">${diffYear}年</span>振り</div>`;
        } else {
            messageHtml = `<div class="text-center"><span class="font-bold text-gray-800">${currentTourShort}</span>での演奏は、<br><span class="font-bold text-gray-800">${prevYear}年</span>の<span class="font-bold text-gray-800">${prevTour}</span>以来</div>`;
        }
    } else {
        messageHtml = `<div class="text-center"><span class="font-bold text-gray-800">${currentTourShort}</span>での演奏が<br><span class="font-bold text-aiko-red text-base ml-1">初披露</span>！🎉</div>`;
    }
    
    document.getElementById('song-detail-modal-title').textContent = `『${songName}』`;
    messageHtml += `<div class="mt-3"><button class="btn-primary px-4 py-2 rounded-full text-sm font-bold" onclick="goSongFromDetail('${songName.replace(/'/g, "\\'")}')">楽曲タブでこの曲を見る</button></div>`;
    document.getElementById('song-detail-modal-message').innerHTML = messageHtml;
    
    liftModal(document.getElementById('song-detail-modal')); document.getElementById('song-detail-modal').style.display = 'flex';

    // ★追加: 戻るボタンを非表示
    const backBtn = document.getElementById('back-button-fixed');
    if (backBtn) backBtn.style.display = 'none';
    
    // モーダル表示のアニメーションをスムーズにするため少し遅延させて描画
    setTimeout(() => {
        renderSongDetailCharts(songName, currentYear, prevYear);
        lucide.createIcons();
    }, 50);
}

function closeSongDetailModal() {
    document.getElementById('song-detail-modal').style.display = 'none';

    // ★追加: 戻るボタンを再表示
    if (document.body.classList.contains('detail-view')) {
        const backBtn = document.getElementById('back-button-fixed');
        if (backBtn) backBtn.style.display = 'none';
    }
}

function renderSongDetailCharts(songName, currentYear, prevYear) {
  const canvasCount = document.getElementById('song-detail-live-count-chart');
  if (chartInstances.songDetailLiveCount) chartInstances.songDetailLiveCount.destroy();

  const years = [];
  const breakdown = { pop: {}, rock: {}, aloha: {}, other: {}, total: {} };
  
  allLiveRecords.forEach(rec => {
    if(!rec.year) return;
    if(!breakdown.total[rec.year]) {
      years.push(rec.year);
      breakdown.total[rec.year] = 0;
      breakdown.pop[rec.year] = 0;
      breakdown.rock[rec.year] = 0;
      breakdown.aloha[rec.year] = 0;
      breakdown.other[rec.year] = 0;
    }
    breakdown.total[rec.year]++;
  });
  years.sort((a,b) => a - b);

  let totalCount = 0;
  const categoryCounts = { pop: 0, rock: 0, aloha: 0, other: 0 };

  allLiveRecords.forEach(rec => {
    if(!rec.year) return;
    
    let isCounted = false;
    rec.setlist.forEach(s => {
      if (s === '__MEDLEY_START__' || s === '__MEDLEY_END__') return;
      const clean = s.replace(/_アンコール/g, '').replace(/#\d+$/g, '').trim();
      if (clean === songName) isCounted = true;
    });

    if (isCounted) {
      totalCount++;
      const shortName = (rec.shortTourName || '').toLowerCase();
      if (shortName.includes('llp')) { breakdown.pop[rec.year]++; categoryCounts.pop++; }
      else if (shortName.includes('llr')) { breakdown.rock[rec.year]++; categoryCounts.rock++; }
      else if (shortName.includes('lla')) { breakdown.aloha[rec.year]++; categoryCounts.aloha++; }
      else { breakdown.other[rec.year]++; categoryCounts.other++; }
    }
  });

  const getDatalabelsConfig = () => ({
    display: (ctx) => {
      const dsIndex = ctx.datasetIndex;
      const dataIndex = ctx.dataIndex;
      const datasets = ctx.chart.data.datasets;
      if (datasets[dsIndex].data[dataIndex] === 0) return false;
      for (let i = dsIndex + 1; i <= 3; i++) {
        if (datasets[i].data[dataIndex] > 0) return false;
      }
      return true;
    },
    // ★ 今のライブの年（currentYear）の数字だけオレンジ色にする
    color: (ctx) => years[ctx.dataIndex] === currentYear ? THEME_COLORS.WARNING : 'gray',
    anchor: 'end', 
    align: 'end', 
    offset: -2,
    // ★ 今のライブの年（currentYear）のフォントサイズを少し大きく（12）にする
    font: (ctx) => ({ 
        size: years[ctx.dataIndex] === currentYear ? 12 : 10, 
        weight: 'bold' 
    }),
    formatter: (value, ctx) => {
      const idx = ctx.dataIndex;
      const ds = ctx.chart.data.datasets;
      return ds[0].data[idx] + ds[1].data[idx] + ds[2].data[idx] + ds[3].data[idx];
    }
  });

  const datalabelsConfig = getDatalabelsConfig();

  const datasets = [
    { label: 'Pop', data: years.map(y => breakdown.pop[y]), backgroundColor: THEME_COLORS.POP, stack: 'stack1', borderRadius: 2, datalabels: datalabelsConfig },
    { label: 'Rock', data: years.map(y => breakdown.rock[y]), backgroundColor: THEME_COLORS.ROCK, stack: 'stack1', borderRadius: 2, datalabels: datalabelsConfig },
    { label: 'Aloha', data: years.map(y => breakdown.aloha[y]), backgroundColor: THEME_COLORS.ALOHA, stack: 'stack1', borderRadius: 2, datalabels: datalabelsConfig },
    { label: 'Other', data: years.map(y => breakdown.other[y]), backgroundColor: THEME_COLORS.EVENT, stack: 'stack1', borderRadius: 2, datalabels: datalabelsConfig },
    {
      label: '未演奏',
      data: years.map(y => {
        const played = breakdown.pop[y] + breakdown.rock[y] + breakdown.aloha[y] + breakdown.other[y];
        return Math.max(0, breakdown.total[y] - played);
      }),
      backgroundColor: THEME_COLORS.BG_GRAY_ALPHA,
      borderColor: THEME_COLORS.BG_GRAY_ALPHA,
      borderWidth: 1,
      stack: 'stack1',
      datalabels: { display: false }
    }
  ];

  chartInstances.songDetailLiveCount = new Chart(canvasCount, {
    type: 'bar',
    data: { labels: years, datasets: datasets },
    plugins: [ChartDataLabels],
    options: {
      ...chartCommonOptions,
      scales: {
        x: { stacked: true, ticks: { font: { size: 10 }, maxRotation: 90, minRotation: 90, autoSkip: false } },
        y: { stacked: true, beginAtZero: true, min: 0, ticks: { font: { size: 10 }, stepSize: 5 } }
      }
    }
  });

  // --- ドーナツグラフの描画 ---
  document.getElementById('song-detail-total-lives').textContent = totalCount;

  document.getElementById('song-detail-category-counts').innerHTML = `
    <div class="grid grid-cols-2 gap-x-2 gap-y-1 text-sm font-bold text-gray-500 mt-2">
      <p class="text-pop truncate">・Pop: ${categoryCounts.pop}</p>
      <p class="text-aloha truncate">・Aloha: ${categoryCounts.aloha}</p>
      <p class="text-rock truncate">・Rock: ${categoryCounts.rock}</p>
      <p class="text-event truncate">・Event: ${categoryCounts.other}</p>
    </div>
  `;

  const canvasCategory = document.getElementById('song-detail-category-doughnut');
  if (chartInstances.songDetailCategory) chartInstances.songDetailCategory.destroy();

  chartInstances.songDetailCategory = new Chart(canvasCategory, {
    type: 'doughnut',
    data: {
      labels: ['Pop', 'Rock', 'Aloha', 'Other'],
      datasets: [{
        data: [categoryCounts.pop, categoryCounts.rock, categoryCounts.aloha, categoryCounts.other],
        backgroundColor: [THEME_COLORS.POP, THEME_COLORS.ROCK, THEME_COLORS.ALOHA, THEME_COLORS.EVENT],
        borderWidth: 0
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '70%',
      plugins: { legend: { display: false }, tooltip: { enabled: false } }
    }
  });
}

// ★追加: 傾向タブの詳細モーダル表示
function showModal(songName, type) {
// ==========================================
    if (!songName) return;
    
    // タイトルの決定
    let title = '';
    if (type === 'opening') title = `「${songName}」<br>オープニング曲の実績`;
    else if (type === 'encore') title = `「${songName}」<br>アンコール曲の実績`;
    else if (type === 'last') title = `「${songName}」<br>ラストソングの実績`;

    // 該当するライブを検索
    const hits = [];
    allLiveRecords.forEach(rec => {
        let isMatch = false;
        
        // メドレーなどを除いたクリーンなリストを作成して判定
        const cleanSetlist = [];
        let inMedley = false;
        rec.setlist.forEach(s => {
            if (s === '__MEDLEY_START__') { inMedley = true; return; }
            if (s === '__MEDLEY_END__') { inMedley = false; return; }
            if (inMedley) return;
            const clean = s.replace(/_アンコール/g, '').replace(/#\d+$/g, '').trim();
            if (clean && clean !== 'メドレー' && !clean.includes('[') && !clean.includes(']')) {
                cleanSetlist.push(clean);
            }
        });

        if (type === 'opening') {
            if (cleanSetlist.length > 0 && cleanSetlist[0] === songName) isMatch = true;
        } else if (type === 'last') {
            if (cleanSetlist.length > 0 && cleanSetlist[cleanSetlist.length - 1] === songName) isMatch = true;
        } else if (type === 'encore') {
            // アンコールは元のセットリストから判定
            let inMedleyEncore = false;
            rec.setlist.forEach(s => {
                if (s === '__MEDLEY_START__') { inMedleyEncore = true; return; }
                if (s === '__MEDLEY_END__') { inMedleyEncore = false; return; }
                if (inMedleyEncore) return;
                if (s.includes('_アンコール')) {
                    const clean = s.replace(/_アンコール/g, '').replace(/#\d+$/g, '').trim();
                    if (clean === songName) isMatch = true;
                }
            });
        }

        if (isMatch) hits.push(rec);
    });

    // モーダルHTML生成
    hits.sort((a, b) => new Date(b.date) - new Date(a.date));
    
    let listHtml = '';
    let countDisplay = '';

    if (type === 'opening') {
        // ツアー名で重複排除してまとめる
        const tourHitsMap = new Map();
        hits.forEach(rec => {
            if (!tourHitsMap.has(rec.tourName)) {
                tourHitsMap.set(rec.tourName, rec);
            }
        });
        const tourHits = Array.from(tourHitsMap.values());
        countDisplay = `計 ${tourHits.length} ツアー`;
        
        listHtml = tourHits.map(rec => `
            <div class="card-base p-4 mb-2 clickable-item border border-gray-100 bg-white" onclick="closeModal(); searchByTourAndSong('${rec.tourName.replace(/'/g, "\\'")}', '${songName.replace(/'/g, "\\'")}')">
                <div class="font-bold text-gray-700 text-center text-lg">${rec.tourName}</div>
                <div class="text-xs text-gray-400 text-center mt-2 flex items-center justify-center gap-1"><i data-lucide="search" class="w-3 h-3"></i> このツアーの公演を検索</div>
            </div>
        `).join('');
    } else {
        countDisplay = `計 ${hits.length} 回`;
        listHtml = hits.map(rec => `
            <div class="card-base p-3 mb-2 clickable-item border border-gray-100 bg-white" onclick="closeModal(); showLiveDetail(allLiveRecords.find(r => r.date === '${rec.date}'))">
                <div class="text-xs text-gray-500">${rec.date}</div>
                <div class="font-bold text-gray-700">${rec.tourName}</div>
                <div class="text-xs text-gray-400 text-right mt-1">${rec.venue}</div>
            </div>
        `).join('');
    }

    if (hits.length === 0) listHtml = '<p class="text-center text-gray-400 my-4">データが見つかりませんでした</p>';

    const html = `
        <h2 class="font-bold text-center text-lg mb-4 text-aiko-pink leading-tight">${title}</h2>
        <p class="text-right text-xs text-gray-400 mb-2">${countDisplay}</p>
        <div class="overflow-y-auto max-h-[60vh]">
            ${listHtml}
        </div>
    `;

    document.getElementById('modal-body').innerHTML = html;
    liftModal(document.getElementById('modal-overlay')); document.getElementById('modal-overlay').style.display = 'flex';
}

// -----------------------------------------------------------
// Music Player (Preview)
// -----------------------------------------------------------
let currentPlayingBtn = null;

window.togglePlay = function(btnElement, url) {
    // 伝播を止める（詳細モーダルや行のクリックイベントが発動するのを防ぐ）
    if(event) event.stopPropagation(); 
    
    const player = document.getElementById('global-audio-player');
    const icon = btnElement.querySelector('.play-icon');

    // すでに同じ曲を再生中の場合は一時停止
    if (player.src === url && !player.paused) {
        player.pause();
        icon.setAttribute('data-lucide', 'play-circle');
        lucide.createIcons();
        return;
    }

    // 他の曲が再生中だった場合、前のボタンを「再生アイコン（赤色）」に戻す
    if (currentPlayingBtn && currentPlayingBtn !== btnElement) {
        const prevIcon = currentPlayingBtn.querySelector('.play-icon');
        if(prevIcon) {
            prevIcon.setAttribute('data-lucide', 'play-circle');
            prevIcon.classList.remove('text-blue-500');
            prevIcon.classList.add('text-aiko-red');
        }
    }

    // 新しい曲を再生
    player.src = url;
    player.play();
    
    // 押したボタンを「一時停止アイコン（青色）」に変更して再生中であることを分かりやすくする
    icon.setAttribute('data-lucide', 'pause-circle');
    icon.classList.remove('text-aiko-red');
    icon.classList.add('text-blue-500');
    lucide.createIcons();
    
    currentPlayingBtn = btnElement;

    // 30秒経って曲が終わったら、アイコンを「再生ボタン（赤色）」に自動で戻す
    player.onended = () => {
        icon.setAttribute('data-lucide', 'play-circle');
        icon.classList.remove('text-blue-500');
        icon.classList.add('text-aiko-red');
        lucide.createIcons();
        currentPlayingBtn = null;
    };
};

