import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { ArrowDown, ArrowDownToLine, ArrowRight, ArrowUp, ArrowUpToLine, Check, ChevronDown, CircleHelp, Clock3, Copy, File, FileArchive, Film, Folder, FolderOpen, HardDrive, Link2, ListFilter, MoreHorizontal, Music2, Pause, Play, Plus, Search, ShieldCheck, Tag, Trash2, X } from 'lucide-react';
import type { Category, Filter, Settings, Torrent, TorrentDetails, TorrentFile } from './types';
import { getTorrentDetails } from './bridge';
import { checkingProgress, formatBytes, formatDate, formatEta, formatSpeed, progress } from './utils';

export const t = (settings: Settings, en: string, ru: string) => settings.language === 'ru' ? ru : en;
const categories: Category[] = ['Movies', 'Music', 'Software', 'Other'];
export const categoryLabel = (settings: Settings, category: Category) => t(settings, category, { Movies: 'Фильмы', Music: 'Музыка', Software: 'Программы', Other: 'Другое' }[category]);

const markPaths = [
  'M22 7H42.4C43.2 7 43.6 7.9 43 8.5L34.8 17H20.8L15.8 22.2H6.9C6.1 22.2 5.7 21.3 6.3 20.7L20.6 7.5C21 7.2 21.5 7 22 7Z',
  'M23 20H33.7C34.5 20 34.9 20.9 34.3 21.5L25.7 30H19.2L11.7 39.3C11.3 39.8 10.7 40 10.1 40H3.8C3 40 2.6 39.1 3.2 38.5L21.6 20.5C22 20.2 22.5 20 23 20Z',
];

export function Logo({ small = false }: { small?: boolean }) {
  const id = useId().replace(/:/g, '');
  return <span className={`logo ${small ? 'logo-small' : ''}`} role="img" aria-label="Flux">
    <svg className="logo-mark" viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <defs><linearGradient id={`mark-${id}`} x1="8" y1="7" x2="34" y2="40" gradientUnits="userSpaceOnUse"><stop stopColor="#91F6C2" /><stop offset=".53" stopColor="#62E7A6" /><stop offset="1" stopColor="#2BC582" /></linearGradient></defs>
      {markPaths.map(path => <path key={path} d={path} fill={`url(#mark-${id})`} />)}
      <path d="M22 7H42.4C43.2 7 43.6 7.9 43 8.5L42.4 9.2H22.3C21.8 9.2 21.3 9.4 20.9 9.8L8.3 21.5H6.9C6.1 21.5 5.8 20.8 6.3 20.3L20.6 7.5C21 7.2 21.5 7 22 7Z" fill="#C6FFE3" fillOpacity=".2" />
    </svg>
    {!small && <svg className="logo-wordmark" viewBox="0 0 67 25" fill="none" aria-hidden="true"><path d="M1 3H15V6.6H5V11.1H13.4V14.6H5V23H1V3ZM20 3H24V23H20V3ZM30 9H34V16.8C34 19 35.1 20.1 36.9 20.1C38.9 20.1 40.2 18.7 40.2 16.4V9H44.2V23H40.4V21.2C39.4 22.6 37.9 23.4 35.7 23.4C32.1 23.4 30 21.2 30 17.4V9ZM49 9H53.7L57.7 14.4L61.7 9H66.3L60 15.8L66.6 23H61.8L57.6 17.4L53.3 23H48.6L55.3 15.8L49 9Z" fill="currentColor" /></svg>}
  </span>;
}

export function IconButton({ children, title, onClick, className = '', disabled = false, pressed }: { children: ReactNode; title: string; onClick?: () => void; className?: string; disabled?: boolean; pressed?: boolean }) {
  return <button type="button" className={`icon-button ${className}`} title={title} aria-label={title} aria-pressed={pressed} onClick={onClick} disabled={disabled}>{children}</button>;
}

export function Dot({ className = '' }: { className?: string }) { return <svg className={`dot ${className}`} viewBox="0 0 8 8" aria-hidden="true"><circle cx="4" cy="4" r="3.5" fill="currentColor" /></svg>; }
export function EmptyValue() { return <svg className="empty-value" viewBox="0 0 12 8" aria-label="Not available" role="img"><path d="M2 4h8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>; }

export function FileIcon({ torrent, size = 21 }: { torrent: Pick<Torrent, 'name' | 'category'>; size?: number }) {
  const Icon = torrent.category === 'Movies' ? Film : torrent.category === 'Music' ? Music2 : /\.(zip|tar|gz)$/i.test(torrent.name) ? FileArchive : torrent.category === 'Software' ? HardDrive : File;
  return <span className={`file-icon file-${torrent.category.toLowerCase()}`}><Icon size={size} strokeWidth={1.8} aria-hidden="true" /></span>;
}

const statusLabels = { downloading: ['Downloading', 'Загрузка'], seeding: ['Seeding', 'Раздача'], completed: ['Completed', 'Готово'], paused: ['Paused', 'Пауза'], checking: ['Checking files', 'Проверка файлов'], error: ['Error', 'Ошибка'] };
export function StatusBadge({ status, settings }: { status: Torrent['status']; settings: Settings }) {
  const label = statusLabels[status];
  return <span className={`status-badge status-${status}`}><Dot />{t(settings, label[0], label[1])}</span>;
}

export function Filters({ filter, setFilter, torrents, settings, sort, setSort }: { filter: Filter; setFilter: (filter: Filter) => void; torrents: Torrent[]; settings: Settings; sort: string; setSort: (sort: string) => void }) {
  const [menu, setMenu] = useState<'sort' | 'labels' | null>(null);
  const filters = [
    { id: 'all', label: t(settings, 'All torrents', 'Все торренты'), count: torrents.length },
    { id: 'downloading', label: t(settings, 'Downloading', 'Загружаются'), count: torrents.filter(item => item.status === 'downloading').length },
    { id: 'seeding', label: t(settings, 'Seeding', 'Раздаются'), count: torrents.filter(item => item.status === 'seeding').length },
    { id: 'completed', label: t(settings, 'Completed', 'Завершены'), count: torrents.filter(item => item.status === 'completed' || item.status === 'seeding').length },
    { id: 'paused', label: t(settings, 'Paused', 'На паузе'), count: torrents.filter(item => item.status === 'paused').length },
  ] as const;
  const sorts = [
    { id: 'added', label: t(settings, 'Date added', 'Дата добавления') },
    { id: 'name', label: t(settings, 'Name A–Z', 'Имя А–Я') },
    { id: 'size', label: t(settings, 'Size', 'Размер') },
    { id: 'progress', label: t(settings, 'Progress', 'Прогресс') },
  ];
  const activeCategory = categories.includes(filter as Category) ? filter as Category : undefined;
  return <div className="filterbar">
    <nav className="filter-tabs" aria-label={t(settings, 'Torrent filters', 'Фильтры торрентов')}>
      {filters.map(item => <button key={item.id} className={`filter-tab ${filter === item.id ? 'active' : ''}`} aria-current={filter === item.id ? 'page' : undefined} onClick={() => setFilter(item.id)}>{item.label}<span>{item.count}</span></button>)}
    </nav>
    <div className="filter-tools">
      <div className="filter-dropdown">
        <button className={`filter-control ${activeCategory ? 'active' : ''}`} title={t(settings, 'Labels', 'Метки')} aria-label={t(settings, 'Labels', 'Метки')} aria-expanded={menu === 'labels'} onClick={() => setMenu(menu === 'labels' ? null : 'labels')}><Tag size={16} /><span>{activeCategory ? categoryLabel(settings, activeCategory) : t(settings, 'Labels', 'Метки')}</span><ChevronDown size={13} /></button>
        {menu === 'labels' && <><div className="popover-dismiss" onClick={() => setMenu(null)} /><div className="popover filter-menu"><button onClick={() => { setFilter('all'); setMenu(null); }}>{t(settings, 'All labels', 'Все метки')}{!activeCategory && <Check size={15} />}</button>{categories.map(category => <button key={category} onClick={() => { setFilter(category); setMenu(null); }}><Dot className={`category-${category.toLowerCase()}`} />{categoryLabel(settings, category)}{filter === category && <Check size={15} />}</button>)}</div></>}
      </div>
      <div className="filter-dropdown sort-dropdown">
        <button className="filter-control" title={t(settings, 'Sort torrents', 'Сортировать торренты')} aria-label={t(settings, 'Sort torrents', 'Сортировать торренты')} aria-expanded={menu === 'sort'} onClick={() => setMenu(menu === 'sort' ? null : 'sort')}><ListFilter size={17} /><span>{sorts.find(item => item.id === sort)?.label}</span><ChevronDown size={13} /></button>
        {menu === 'sort' && <><div className="popover-dismiss" onClick={() => setMenu(null)} /><div className="popover filter-menu"><span className="menu-caption">{t(settings, 'Sort by', 'Сортировать по')}</span>{sorts.map(item => <button key={item.id} onClick={() => { setSort(item.id); setMenu(null); }}>{item.label}{sort === item.id && <Check size={15} />}</button>)}</div></>}
      </div>
    </div>
  </div>;
}

export function TorrentTable({ torrents, selected, checked, setSelected, setChecked, onContext, sort, setSort, settings, onAdd, onFolder, filtered }: { torrents: Torrent[]; selected: string | null; checked: string[]; setSelected: (id: string) => void; setChecked: (ids: string[]) => void; onContext: (id: string, x: number, y: number) => void; sort: string; setSort: (sort: string) => void; settings: Settings; onAdd: () => void; onFolder: (torrent: Torrent) => void; filtered: boolean }) {
  const allChecked = torrents.length > 0 && torrents.every(item => checked.includes(item.id));
  const selectByKey = (event: ReactKeyboardEvent, index: number) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const next = torrents[index + (event.key === 'ArrowDown' ? 1 : -1)];
    if (next) { setSelected(next.id); const row = event.currentTarget.parentElement?.querySelectorAll<HTMLTableRowElement>('tr')[index + (event.key === 'ArrowDown' ? 1 : -1)]; row?.focus(); }
  };
  return <section className="torrent-section" aria-label={t(settings, 'Torrent queue', 'Очередь торрентов')}>
    <div className="table-scroll"><table className="torrent-table">
      <colgroup><col className="col-check" /><col className="col-name" /><col className="col-size" /><col className="col-progress" /><col className="col-down" /><col className="col-up" /><col className="col-eta" /><col className="col-status" /><col className="col-more" /></colgroup>
      <thead><tr><th className="checkbox-cell"><input type="checkbox" aria-label="Select all torrents" checked={allChecked} onChange={() => setChecked(allChecked ? [] : torrents.map(item => item.id))} /></th>
        <th className="name-cell"><button onClick={() => setSort(sort === 'name' ? 'added' : 'name')}>{t(settings, 'Name', 'Имя')}{sort === 'name' && <ArrowDown size={13} />}</button></th>
        <th className="size-cell"><button onClick={() => setSort(sort === 'size' ? 'added' : 'size')}>{t(settings, 'Size', 'Размер')}{sort === 'size' && <ArrowDown size={13} />}</button></th>
        <th className="progress-cell"><button onClick={() => setSort(sort === 'progress' ? 'added' : 'progress')}>{t(settings, 'Progress', 'Прогресс')}{sort === 'progress' && <ArrowDown size={13} />}</button></th>
        <th className="speed-cell down-cell"><span><ArrowDownToLine size={13} />{t(settings, 'Down', 'Загрузка')}</span></th><th className="speed-cell up-cell"><span><ArrowUpToLine size={13} />{t(settings, 'Up', 'Отдача')}</span></th><th className="eta-cell">ETA</th><th className="status-cell">{t(settings, 'Status', 'Статус')}</th><th className="more-cell"><span className="sr-only">{t(settings, 'Actions', 'Действия')}</span></th></tr></thead>
      <tbody>{torrents.map((torrent, index) => <tr key={torrent.id} className={`${selected === torrent.id ? 'selected' : ''} ${checked.includes(torrent.id) ? 'checked' : ''}`} onClick={() => setSelected(torrent.id)} onDoubleClick={() => onFolder(torrent)} onContextMenu={event => { event.preventDefault(); setSelected(torrent.id); onContext(torrent.id, event.clientX, event.clientY); }} tabIndex={0} onKeyDown={event => { if (event.key === 'Enter') setSelected(torrent.id); selectByKey(event, index); }} aria-selected={selected === torrent.id}>
        <td className="checkbox-cell" onClick={event => event.stopPropagation()}><input type="checkbox" aria-label={`Select ${torrent.name}`} checked={checked.includes(torrent.id)} onChange={() => setChecked(checked.includes(torrent.id) ? checked.filter(id => id !== torrent.id) : [...checked, torrent.id])} /></td>
        <td className="name-cell"><div className="torrent-name"><FileIcon torrent={torrent} /><div><div className="name-text" title={torrent.name}>{torrent.name}</div><div className="torrent-subtitle"><span>{categoryLabel(settings, torrent.category)}</span><Dot /><span title={new Date(torrent.added).toLocaleString()}>{formatDate(torrent.added)}</span></div></div></div></td>
        <td className="size-cell">{torrent.size ? formatBytes(torrent.size) : <EmptyValue />}</td>
        <td className="progress-cell"><div className="progress-label"><span>{(torrent.status === 'checking' ? checkingProgress(torrent) : progress(torrent)).toFixed(1)}%</span>{torrent.status === 'checking' ? <span title={t(settings, 'Checking existing files, not downloading from the network', 'Проверка файлов на диске, не загрузка из сети')}>{t(settings, 'Checking', 'Проверка')}</span> : torrent.status === 'downloading' && <span title={t(settings, 'Verified data on disk, not received in this session', 'Проверенные данные на диске, не полученные в этой сессии')}>{formatBytes(torrent.downloaded)} {t(settings, 'on disk', 'на диске')}</span>}</div><div className={`progress-track progress-${torrent.status}`} role="progressbar" aria-label={torrent.status === 'checking' ? t(settings, 'Checking existing files', 'Проверка файлов на диске') : t(settings, 'Verified download progress', 'Проверенный прогресс загрузки')} aria-valuetext={torrent.status === 'checking' ? t(settings, 'Checking, not downloading', 'Проверка, не загрузка') : undefined} aria-valuenow={Math.round(torrent.status === 'checking' ? checkingProgress(torrent) : progress(torrent))} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${torrent.status === 'checking' ? checkingProgress(torrent) : progress(torrent)}%` }} /></div></td>
        <td className="speed-cell down-cell">{torrent.down > 0 ? <span className="down-speed"><ArrowDown size={14} />{formatSpeed(torrent.down)}</span> : <EmptyValue />}</td>
        <td className="speed-cell up-cell">{torrent.up > 0 ? <span className="up-speed"><ArrowUp size={14} />{formatSpeed(torrent.up)}</span> : <EmptyValue />}</td>
        <td className="eta-cell">{torrent.eta === null ? <EmptyValue /> : formatEta(torrent.eta)}</td><td className="status-cell"><StatusBadge status={torrent.status} settings={settings} /></td>
        <td className="more-cell"><button className="icon-button more-button" title={`More actions for ${torrent.name}`} aria-label={`More actions for ${torrent.name}`} onClick={event => { event.stopPropagation(); const rect = event.currentTarget.getBoundingClientRect(); setSelected(torrent.id); onContext(torrent.id, rect.right - 14, rect.bottom + 4); }}><MoreHorizontal size={19} /></button></td>
      </tr>)}</tbody>
    </table>{!torrents.length && <div className="empty-state"><div className="empty-icon"><Search size={29} strokeWidth={1.6} /></div><h2>{filtered ? t(settings, 'No torrents found', 'Торренты не найдены') : t(settings, 'Your queue is empty', 'Очередь пуста')}</h2><p>{filtered ? t(settings, 'Try a different search or filter.', 'Попробуйте другой поиск или фильтр.') : t(settings, 'Add a torrent file or magnet link to get started.', 'Добавьте торрент-файл или magnet-ссылку, чтобы начать.')}</p>{!filtered && <button className="button primary" onClick={onAdd}><Plus size={17} />{t(settings, 'Add torrent', 'Добавить торрент')}</button>}</div>}</div>
  </section>;
}

const demoDown = [0.72, 0.70, 0.77, 0.74, 0.88, 0.82, 0.91, 0.84, 1.03, 0.94, 1.12, 1.08, 1.26, 1.19, 1.38, 1.29, 1.45, 1.34, 1.56, 1.48, 1.62, 1.55, 1.68, 1.61, 1.75, 1.68, 1.83, 1.73, 1.87, 1.81, 1.97, 1.91, 2.04, 1.96, 2.13, 2.06, 2.21, 2.16, 2.29, 2.23, 2.38, 2.29, 2.43, 2.34, 2.49, 2.39, 2.48, 2.42, 2.51, 2.44];
const demoUp = [0.13, 0.15, 0.12, 0.18, 0.15, 0.20, 0.18, 0.22, 0.19, 0.25, 0.23, 0.29, 0.24, 0.27, 0.30, 0.26, 0.31, 0.29, 0.34, 0.31, 0.35, 0.32, 0.37, 0.35, 0.38, 0.34, 0.40, 0.37, 0.42, 0.39, 0.44, 0.42, 0.46, 0.43, 0.48, 0.45, 0.49, 0.47, 0.51, 0.48, 0.53, 0.49, 0.55, 0.52, 0.56, 0.54, 0.58, 0.55, 0.60, 0.57];

export function SpeedChart({ history, large = false, settings }: { history?: { down: number[]; up: number[] }; large?: boolean; settings: Settings }) {
  const id = useId().replace(/:/g, '');
  const max = history ? Math.max(1024 ** 2, ...history.down, ...history.up) : 3 * 1024 ** 2;
  const down = history ? history.down : demoDown.map(value => value * 1024 ** 2);
  const up = history ? history.up : demoUp.map(value => value * 1024 ** 2);
  const makePath = (values: number[]) => values.length > 1 ? values.map((value, index) => `${index ? 'L' : 'M'}${index / (values.length - 1) * 300} ${67 - value / max * 55}`).join(' ') : `M0 ${67 - (values[0] || 0) / max * 55} L300 ${67 - (values[0] || 0) / max * 55}`;
  const downPath = makePath(down); const upPath = makePath(up);
  return <div className={`speed-chart ${large ? 'large' : ''}`}><div className="chart-scale"><span>{(max / 1024 ** 2).toFixed(max < 2 * 1024 ** 2 ? 1 : 0)} MB/s</span><span>{(max / 1024 ** 2 / 2).toFixed(1)}</span><span>0</span></div><div className="chart-plot"><svg viewBox="0 0 300 76" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id={`chart-${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#65E5A3" stopOpacity=".2" /><stop offset="100%" stopColor="#65E5A3" stopOpacity="0" /></linearGradient></defs><path d="M0 12H300M0 39.5H300M0 67H300" stroke="#2A3034" strokeWidth="1" strokeDasharray="2 4" vectorEffect="non-scaling-stroke" /><path d={`${downPath} L300 76 L0 76 Z`} fill={`url(#chart-${id})`} /><path d={downPath} fill="none" stroke="#65E5A3" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" /><path d={upPath} fill="none" stroke="#7CA8FF" strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" /></svg><div className="chart-times"><span>{t(settings, '60s ago', '60 с назад')}</span><span>{t(settings, '30s', '30 с')}</span><span>{t(settings, 'now', 'сейчас')}</span></div></div></div>;
}

export function Details({ torrent, settings, native = false, onClose, onFolder, onCopy, onFiles, onTracker, history }: { torrent: Torrent | undefined; settings: Settings; native?: boolean; onClose: () => void; onFolder: () => void; onCopy: () => void; onFiles: (ids: string[]) => void | Promise<void>; onTracker: (url: string) => void | Promise<void>; history?: { down: number[]; up: number[] } }) {
  const [tab, setTab] = useState('general'); const [tracker, setTracker] = useState('');
  const [detail, setDetail] = useState<{ id: string; data: TorrentDetails }>({ id: '', data: {} });
  const [detailError, setDetailError] = useState('');
  const [revision, setRevision] = useState(0);
  const [progressMap, setProgressMap] = useState<{ id: string; values: Record<number, number> }>({ id: '', values: {} });
  const fileCache = useRef<{ id: string; revision: number; files: TorrentFile[] } | null>(null);
  const id = torrent?.id;
  const status = torrent?.status;
  const trackerCount = torrent?.trackerCount;
  const metadataFileCount = torrent?.fileCount;
  useEffect(() => { setDetailError(''); }, [id, tab]);
  useEffect(() => {
    if (!native || !id || !['files', 'peers', 'trackers'].includes(tab)) return;
    let active = true; let pending = false;
    const load = async () => {
      if (pending) return;
      pending = true;
      try {
        if (tab === 'files') {
          if (fileCache.current?.id === id && fileCache.current.revision === revision && (metadataFileCount == null || fileCache.current.files.length === metadataFileCount)) {
            if (!['downloading', 'seeding', 'completed', 'paused'].includes(status ?? '')) return;
            const value = await getTorrentDetails(id, 'file_progress');
            if (active && value.fileProgress) setProgressMap({ id, values: Object.fromEntries(value.fileProgress.map((bytes, index) => [index, bytes])) });
            if (active && value.fileProgressChanges?.length) setProgressMap(previous => ({ id, values: { ...(previous.id === id ? previous.values : {}), ...Object.fromEntries(value.fileProgressChanges!) } }));
          } else {
            const value = await getTorrentDetails(id, 'files');
            if (active && value.files) {
              fileCache.current = { id, revision, files: value.files };
              setDetail(previous => ({ id, data: { ...(previous.id === id ? previous.data : {}), files: value.files } }));
              setProgressMap({ id, values: {} });
            }
          }
        } else if (tab === 'peers' || tab === 'trackers') {
          const value = await getTorrentDetails(id, tab);
          if (active) setDetail(previous => ({ id, data: { ...(previous.id === id ? previous.data : {}), ...value } }));
        }
        if (active) setDetailError('');
      } catch (error) { if (active) setDetailError(error instanceof Error ? error.message : String(error)); }
      finally { pending = false; }
    };
    void load();
    const timer = tab === 'peers' && (status === 'downloading' || status === 'seeding') ? setInterval(() => void load(), 2000) : tab === 'files' && status === 'downloading' ? setInterval(() => void load(), 3000) : undefined;
    return () => { active = false; if (timer) clearInterval(timer); };
  }, [id, tab, native, revision, status, trackerCount, metadataFileCount]);
  if (!torrent) return null;
  const data = detail.id === torrent.id ? detail.data : {};
  const files = native ? data.files ?? (fileCache.current?.id === torrent.id && fileCache.current.revision === revision ? fileCache.current.files : []) : torrent.files;
  const peers = native ? data.peers ?? [] : torrent.peers;
  const trackers = native ? data.trackers ?? [] : torrent.trackers;
  const fileCount = torrent.fileCount ?? files.length;
  const selectedCount = torrent.selectedCount ?? files.filter(file => file.included).length;
  const peerCount = torrent.peerCount ?? peers.length;
  const discovered = torrent.discoveredPeers ?? torrent.leeches;
  const trackerTotal = torrent.trackerCount ?? trackers.length;
  const tabs = [{ id: 'general', name: t(settings, 'General', 'Общее') }, { id: 'files', name: t(settings, 'Files', 'Файлы'), count: fileCount }, { id: 'peers', name: t(settings, 'Peers', 'Пиры'), count: peerCount }, { id: 'trackers', name: t(settings, 'Trackers', 'Трекеры'), count: trackerTotal }, { id: 'speed', name: t(settings, 'Speed', 'Скорость') }];
  const percent = progress(torrent);
  const checking = torrent.status === 'checking';
  const pieceCount = torrent.pieceCount;
  const verified = checking ? null : torrent.verifiedBytes === null ? null : torrent.verifiedBytes ?? torrent.downloaded;
  const selectedSize = torrent.selectedSize ?? files.reduce((sum, file) => sum + (file.included ? file.size : 0), 0);
  const changeFiles = (ids: string[]) => { const result = onFiles(ids); void Promise.resolve(result).then(() => setRevision(value => value + 1)); };
  const changeTracker = (url: string) => { const result = onTracker(url); void Promise.resolve(result).then(() => setRevision(value => value + 1)); };
  return <section className="details-panel" aria-label={t(settings, 'Torrent details', 'Детали торрента')}>
    <div className="details-tabs"><div role="tablist" aria-label={t(settings, 'Torrent details', 'Детали торрента')}>{tabs.map(item => <button key={item.id} role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'active' : ''} onClick={() => setTab(item.id)}>{item.name}{item.count !== undefined && <span>{item.count}</span>}</button>)}</div><div className="details-actions"><button className="text-action" onClick={onFolder}><FolderOpen size={16} />{t(settings, 'Open folder', 'Открыть папку')}</button><IconButton title={t(settings, 'Copy magnet link', 'Копировать magnet-ссылку')} onClick={onCopy}><Copy size={16} /></IconButton><IconButton title={t(settings, 'Close torrent details', 'Закрыть детали торрента')} onClick={onClose}><X size={18} /></IconButton></div></div>
    {tab === 'general' && <div className="details-content">
      {checking && <div className="checking-note" role="status"><Search size={17} /><div><strong>{t(settings, 'Checking existing files — not downloading from the network.', 'Проверка файлов на диске — загрузка из сети ещё не началась.')}</strong><span>{torrent.checkingPaused ? t(settings, 'The torrent will remain paused after the check.', 'После проверки торрент останется на паузе.') : t(settings, 'Downloading will start after the check if data is missing.', 'Если данных не хватает, после проверки начнётся загрузка.')}</span></div><span>{torrent.checkedBytes == null ? <EmptyValue /> : `${formatBytes(torrent.checkedBytes)} / ${torrent.size ? formatBytes(torrent.size) : '—'}`} <strong>{checkingProgress(torrent).toFixed(1)}%</strong></span></div>}
      <div className="detail-column transfer-column"><div className="detail-heading">{t(settings, 'Transfer', 'Передача')}<StatusBadge status={torrent.status} settings={settings} /></div><div className="detail-metrics"><div><span title={t(settings, 'Existing and newly verified data on disk; not network traffic', 'Существующие и новые проверенные данные на диске, не сетевой трафик')}>{t(settings, 'On disk (verified)', 'На диске (проверено)')}</span><strong>{verified == null ? <EmptyValue /> : formatBytes(verified)} <small>/ {torrent.size ? formatBytes(torrent.size) : <EmptyValue />}</small></strong></div><div><span title={t(settings, 'Data received from peers since Flux started', 'Данные от пиров с момента запуска Flux')}>{t(settings, 'Received this session', 'Получено за эту сессию')}</span><strong>{torrent.receivedBytes == null ? <EmptyValue /> : formatBytes(torrent.receivedBytes)}</strong></div><div><span>{t(settings, 'Uploaded', 'Отдано')}</span><strong>{torrent.uploaded == null ? <EmptyValue /> : formatBytes(torrent.uploaded)}</strong></div><div><span title={native ? t(settings, 'Connected / discovered peers', 'Подключённые / найденные пиры') : undefined}>{t(settings, 'Peers', 'Пиры')}</span><strong>{peerCount} <small>/ {discovered ?? <EmptyValue />}</small></strong></div></div></div>
      <div className="detail-column file-summary-column"><div className="detail-heading">{t(settings, 'Files & location', 'Файлы и расположение')}<button className="text-action" onClick={() => setTab('files')}>{t(settings, 'View files', 'Смотреть файлы')}<ArrowRight size={13} /></button></div><div className="detail-metrics"><div><span>{t(settings, 'Selected', 'Выбрано')}</span><strong>{fileCount ? `${selectedCount} / ${fileCount}` : <EmptyValue />}</strong></div><div><span>{t(settings, 'Selected size', 'Размер выбранного')}</span><strong>{fileCount ? formatBytes(selectedSize) : <EmptyValue />} {fileCount > 0 && selectedSize !== torrent.size && <small>/ {formatBytes(torrent.size)}</small>}</strong></div></div><button className="save-path" onClick={onFolder} title={torrent.savePath}><Folder size={15} /><span>{t(settings, 'Folder:', 'Папка:')} {torrent.savePath}</span></button><div className="detail-secondary"><span>{t(settings, 'Pieces in torrent', 'Частей в торренте')}: <strong>{pieceCount == null ? <EmptyValue /> : pieceCount.toLocaleString()}</strong></span><span>{t(settings, 'Progress', 'Прогресс')}: <strong>{checking ? t(settings, 'Checking', 'Проверка') : `${percent.toFixed(1)}%`}</strong></span></div></div>
      {torrent.error && <div className="form-error detail-error" role="alert">{torrent.error}</div>}
    </div>}
    {tab === 'files' && <DetailFiles id={torrent.id} files={files} progress={progressMap.id === torrent.id ? progressMap.values : undefined} selectedSize={selectedSize} fileCount={fileCount} selectedCount={selectedCount} total={torrent.size} settings={settings} checking={checking} loading={native && !files.length && fileCount > 0 && !detailError} error={detailError} onFiles={changeFiles} />}

    {tab === 'peers' && <div className="detail-table-wrap">{native && <div className="detail-file-summary"><span>{t(settings, 'Discovered', 'Найдено')}: <strong>{discovered ?? 0}</strong></span><span>{t(settings, 'Connecting', 'Подключение')}: <strong>{torrent.connectingPeers ?? 0}</strong></span><span>{t(settings, 'Queued', 'В очереди')}: <strong>{torrent.queuedPeers ?? 0}</strong></span><span>{t(settings, 'Unavailable', 'Недоступны')}: <strong>{torrent.deadPeers ?? 0}</strong></span></div>}<table className="detail-table"><thead><tr><th>{t(settings, 'Address', 'Адрес')}</th>{native ? <><th>{t(settings, 'State', 'Состояние')}</th><th>{t(settings, 'Down', 'Загрузка')}</th><th>{t(settings, 'Received', 'Получено')}</th></> : <><th>{t(settings, 'Client', 'Клиент')}</th><th>{t(settings, 'Country', 'Страна')}</th><th>{t(settings, 'Down', 'Загрузка')}</th><th>{t(settings, 'Up', 'Отдача')}</th><th>{t(settings, 'Progress', 'Прогресс')}</th></>}</tr></thead><tbody>{peers.map(peer => <tr key={peer.address}><td>{peer.address}</td>{native ? <><td>{peer.state ? t(settings, peer.state === 'live' ? 'Connected' : peer.state === 'connecting' ? 'Connecting' : peer.state === 'queued' ? 'Queued' : peer.state === 'dead' ? 'Unavailable' : 'Not needed', peer.state === 'live' ? 'Подключён' : peer.state === 'connecting' ? 'Подключение' : peer.state === 'queued' ? 'В очереди' : peer.state === 'dead' ? 'Недоступен' : 'Не нужен') : <EmptyValue />}</td><td className="green-text">{formatSpeed(peer.down)}</td><td>{peer.received == null ? <EmptyValue /> : formatBytes(peer.received)}</td></> : <><td>{peer.client ?? <EmptyValue />}</td><td>{peer.country ?? <EmptyValue />}</td><td className="green-text">{formatSpeed(peer.down)}</td><td className="blue-text">{peer.up == null ? <EmptyValue /> : formatSpeed(peer.up)}</td><td>{peer.progress == null ? <EmptyValue /> : `${peer.progress}%`}</td></>}</tr>)}</tbody></table>{!peers.length && <div className="detail-empty">{detailError || t(settings, native ? 'No peers found yet.' : 'No connected peers yet.', native ? 'Пиры пока не найдены.' : 'Пока нет подключённых пиров.')}</div>}{native && peers.length === 256 && <div className="detail-file-summary">{t(settings, 'Showing up to 256 peers; connected peers are prioritized.', 'Показано до 256 пиров; подключённые идут первыми.')}</div>}</div>}
    {tab === 'trackers' && <div className="detail-table-wrap"><table className="detail-table"><thead><tr><th>{t(settings, 'Tracker', 'Трекер')}</th><th>{t(settings, 'Status', 'Статус')}</th><th>{t(settings, 'Peers', 'Пиры')}</th><th>{t(settings, 'Seeds', 'Сиды')}</th></tr></thead><tbody>{trackers.map(item => <tr key={item.url}><td><Link2 size={14} />{item.url}</td><td><span className="green-text">{native && item.status === 'Configured' ? t(settings, 'Configured', 'Настроен') : item.status}</span></td><td>{item.peers == null ? <EmptyValue /> : item.peers}</td><td>{item.seeds == null ? <EmptyValue /> : item.seeds}</td></tr>)}</tbody></table>{!trackers.length && <div className="detail-empty">{detailError || t(settings, 'No trackers configured.', 'Трекеры не настроены.')}</div>}{native && trackers.length > 0 && <div className="detail-file-summary">{t(settings, 'Per-tracker status and counts are not exposed by the engine.', 'Движок не предоставляет статус и счётчики по каждому трекеру.')}</div>}<form className="tracker-form" onSubmit={event => { event.preventDefault(); if (tracker.trim()) { changeTracker(tracker.trim()); setTracker(''); } }}><input value={tracker} onChange={event => setTracker(event.target.value)} placeholder="udp://tracker.example.com:1337/announce" aria-label="Tracker URL" /><button className="button secondary" type="submit"><Plus size={15} />{t(settings, 'Add tracker', 'Добавить трекер')}</button></form></div>}
    {tab === 'speed' && <div className="speed-detail"><SpeedChart large history={history} settings={settings} /><div><span><ArrowDown size={17} />{t(settings, 'Download', 'Загрузка')}</span><strong>{formatSpeed(torrent.down)}</strong><span><ArrowUp size={17} />{t(settings, 'Upload', 'Отдача')}</span><strong>{formatSpeed(torrent.up)}</strong></div></div>}
  </section>;
}

function DetailFiles({ id, files, progress: fileProgress, selectedSize, fileCount, selectedCount, total, settings, checking, loading, error, onFiles }: { id: string; files: TorrentFile[]; progress?: Record<number, number>; selectedSize: number; fileCount: number; selectedCount: number; total: number; settings: Settings; checking: boolean; loading: boolean; error: string; onFiles: (ids: string[]) => void }) {
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(160);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const update = () => setViewport(element.clientHeight);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update); observer.observe(element); return () => observer.disconnect();
  }, []);
  useEffect(() => { setScrollTop(0); if (scroll.current) scroll.current.scrollTop = 0; }, [id]);
  const rowHeight = 31;
  const virtual = files.length > 75;
  const start = virtual ? Math.max(0, Math.floor(Math.max(0, scrollTop - 25) / rowHeight) - 3) : 0;
  const end = virtual ? Math.min(files.length, start + Math.ceil(viewport / rowHeight) + 6) : files.length;
  return <div ref={scroll} className="detail-table-wrap" onScroll={event => { if (virtual) setScrollTop(event.currentTarget.scrollTop); }}><div className="detail-file-summary"><span>{t(settings, 'Selected', 'Выбрано')} <strong>{selectedCount} / {fileCount}</strong></span><span>{formatBytes(selectedSize)} / {formatBytes(total)}</span>{checking && <small>{t(settings, 'File selection is available after checking.', 'Выбор файлов доступен после проверки.')}</small>}</div><table className="detail-table"><thead><tr><th><input type="checkbox" aria-label={t(settings, 'Select all files', 'Выбрать все файлы')} disabled={checking || !files.length} checked={files.length > 0 && files.every(file => file.included)} onChange={event => onFiles(event.target.checked ? files.map((_, index) => String(index)) : [])} /></th><th>{t(settings, 'File name', 'Имя файла')}</th><th>{t(settings, 'Size', 'Размер')}</th><th>{t(settings, 'Verified', 'Проверено')}</th></tr></thead><tbody>{virtual && start > 0 && <tr aria-hidden="true"><td colSpan={4} style={{ height: start * rowHeight, padding: 0 }} /></tr>}{files.slice(start, end).map((file, offset) => { const index = start + offset; const bytes = fileProgress?.[index]; const percent = bytes == null ? file.progress : file.size ? Math.min(100, bytes / file.size * 100) : 100; return <tr key={`${file.name}-${index}`}><td><input type="checkbox" aria-label={`${t(settings, 'Download', 'Скачать')} ${file.name}`} disabled={checking} checked={file.included} onChange={() => onFiles(files.map((item, i) => i === index ? !item.included : item.included).map((included, i) => included ? String(i) : '').filter(Boolean))} /></td><td><File size={15} />{file.name}</td><td>{formatBytes(file.size)}</td><td>{checking ? <EmptyValue /> : `${percent.toFixed(1)}%`}</td></tr>; })}{virtual && end < files.length && <tr aria-hidden="true"><td colSpan={4} style={{ height: (files.length - end) * rowHeight, padding: 0 }} /></tr>}</tbody></table>{!files.length && <div className="detail-empty">{error || t(settings, loading ? 'Loading files…' : 'Files will appear when metadata is available.', loading ? 'Загрузка файлов…' : 'Файлы появятся после получения метаданных.')}</div>}</div>;
}

export function Modal({ title, subtitle, icon, children, onClose, className = '' }: { title: string; subtitle?: string; icon?: ReactNode; children: ReactNode; onClose: () => void; className?: string }) {
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const focusable = () => Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not([hidden]), textarea, select, [tabindex="0"]') || []).filter(element => element.offsetParent !== null);
    const frame = requestAnimationFrame(() => { const first = dialog.current?.querySelector<HTMLElement>('[data-autofocus], textarea'); (first || focusable()[0])?.focus(); });
    const trap = (event: KeyboardEvent) => { if (event.key !== 'Tab') return; const items = focusable(); if (!items.length) return; const first = items[0]; const last = items[items.length - 1]; if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); } };
    document.addEventListener('keydown', trap);
    return () => { cancelAnimationFrame(frame); document.removeEventListener('keydown', trap); previous?.focus(); };
  }, []);
  return <div className="modal-overlay" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><section ref={dialog} className={`modal ${className}`} role="dialog" aria-modal="true" aria-label={title}><div className="modal-heading"><div>{icon && <span className="modal-icon">{icon}</span>}<div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div></div><IconButton title={document.documentElement.lang === 'ru' ? 'Закрыть окно' : 'Close dialog'} onClick={onClose}><X size={20} /></IconButton></div>{children}</section></div>;
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) { return <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`toggle ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}><span>{checked && <Check size={10} strokeWidth={3} />}</span></button>; }

export function Help({ onClose, settings }: { onClose: () => void; settings: Settings }) {
  const shortcuts = [[t(settings, 'Add torrent file', 'Добавить торрент-файл'), 'Ctrl / Cmd O'], [t(settings, 'Add magnet link', 'Добавить magnet-ссылку'), 'Ctrl / Cmd U'], [t(settings, 'Search torrents', 'Поиск торрентов'), 'Ctrl / Cmd K'], [t(settings, 'Settings', 'Настройки'), 'Ctrl / Cmd ,'], [t(settings, 'Pause / resume selected', 'Пауза / продолжить'), 'Space'], [t(settings, 'Remove selected', 'Удалить выбранное'), 'Delete'], [t(settings, 'Close dialog', 'Закрыть окно'), 'Esc']];
  return <Modal title={t(settings, 'Help & shortcuts', 'Помощь и горячие клавиши')} subtitle={t(settings, 'Keyboard shortcuts and application information.', 'Горячие клавиши и сведения о приложении.')} icon={<CircleHelp size={21} />} onClose={onClose} className="help-modal"><div className="help-content"><div className="help-about"><Logo /><div><strong>1.0.0</strong><p>{t(settings, 'A Rust-powered BitTorrent client for Windows, macOS and Linux.', 'BitTorrent-клиент на Rust для Windows, macOS и Linux.')}</p></div><span><ShieldCheck size={17} />{t(settings, 'No ads or tracking', 'Без рекламы и слежки')}</span></div><h3>{t(settings, 'Keyboard shortcuts', 'Горячие клавиши')}</h3><div className="shortcut-list">{shortcuts.map(([name, key]) => <div key={name}><span>{name}</span><kbd>{key}</kbd></div>)}</div><div className="help-note"><Clock3 size={17} /><span>{t(settings, 'Tip: drag and drop a .torrent file anywhere to add it.', 'Совет: перетащите .torrent-файл в любое место, чтобы добавить его.')}</span></div></div><div className="modal-footer"><button className="button primary" onClick={onClose}>{t(settings, 'Got it', 'Понятно')}<ArrowRight size={16} /></button></div></Modal>;
}

export function ContextMenu({ x, y, onClose, onAction, torrent, settings }: { x: number; y: number; onClose: () => void; onAction: (action: string) => void; torrent: Torrent; settings: Settings }) {
  const canStart = torrent.status === 'paused' || torrent.status === 'error' || torrent.status === 'completed';
  return <><div className="popover-dismiss" onClick={onClose} /><div className="context-menu popover" style={{ left: Math.max(8, Math.min(x, window.innerWidth - 220)), top: Math.max(8, Math.min(y, window.innerHeight - 210)) }}>{torrent.status !== 'checking' && <button onClick={() => onAction(canStart ? 'start' : 'pause')}>{canStart ? <Play size={16} /> : <Pause size={16} />}{canStart ? t(settings, 'Start torrent', 'Запустить торрент') : t(settings, 'Pause torrent', 'Приостановить торрент')}</button>}<button onClick={() => onAction('folder')}><FolderOpen size={16} />{t(settings, 'Open folder', 'Открыть папку')}</button><button onClick={() => onAction('copy')}><Copy size={16} />{t(settings, 'Copy magnet link', 'Копировать magnet-ссылку')}</button><div className="menu-divider" /><button className="danger-text" onClick={() => onAction('remove')}><Trash2 size={16} />{t(settings, 'Remove torrent', 'Удалить торрент')}</button></div></>;
}
