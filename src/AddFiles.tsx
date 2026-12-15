import { useEffect, useMemo, useRef, useState } from 'react';
import { File, Search } from 'lucide-react';
import type { Settings, TorrentFile } from './types';
import { formatBytes, outputFile, selectedFileSize } from './utils';
import { t } from './components';

export function FilePreviewList({ files, selected, onChange, settings, destination, createSubfolder, folderName }: { files: TorrentFile[]; selected: number[]; onChange: (ids: number[]) => void; settings: Settings; destination: string; createSubfolder: boolean; folderName: string }) {
  const [query, setQuery] = useState('');
  const [scrollTop, setScrollTop] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const chosen = useMemo(() => new Set(selected), [selected]);
  const matches = useMemo(() => files.map((file, index) => ({ file, index })).filter(({ file }) => file.name.toLowerCase().includes(query.toLowerCase())), [files, query]);
  const total = files.reduce((sum, file) => sum + file.size, 0);
  const selectedSize = selectedFileSize(files.map((file, index) => ({ ...file, included: chosen.has(index) })));
  const visibleAll = matches.length > 0 && matches.every(({ index }) => chosen.has(index));
  const rowHeight = 33;
  const viewport = 180;
  const virtual = matches.length > 75;
  const start = virtual ? Math.max(0, Math.floor(scrollTop / rowHeight) - 4) : 0;
  const end = virtual ? Math.min(matches.length, start + Math.ceil(viewport / rowHeight) + 8) : matches.length;
  useEffect(() => { setQuery(''); setScrollTop(0); if (scroll.current) scroll.current.scrollTop = 0; }, [files]);
  const toggle = (index: number) => { const next = new Set(chosen); if (next.has(index)) next.delete(index); else next.add(index); onChange([...next].sort((a, b) => a - b)); };
  const selectVisible = (value: boolean) => { const next = new Set(chosen); for (const { index } of matches) if (value) next.add(index); else next.delete(index); onChange([...next].sort((a, b) => a - b)); };
  return <section className="add-files" aria-label={t(settings, 'Files to download', 'Файлы для загрузки')}>
    <div className="add-files-heading"><strong>{t(settings, 'Files', 'Файлы')} <span>{files.length}</span></strong><div><button type="button" onClick={() => onChange(files.map((_, index) => index))}>{t(settings, 'Select all', 'Выбрать все')}</button><button type="button" onClick={() => onChange([])}>{t(settings, 'Select none', 'Снять все')}</button></div></div>
    {files.length > 8 && <div className="file-search"><Search size={15} /><input value={query} onChange={event => { setQuery(event.target.value); setScrollTop(0); if (scroll.current) scroll.current.scrollTop = 0; }} placeholder={t(settings, 'Find a file…', 'Найти файл…')} aria-label={t(settings, 'Find a file', 'Найти файл')} /></div>}
    <div className="add-file-columns"><label><input type="checkbox" aria-label={t(settings, 'Select visible files', 'Выбрать видимые файлы')} checked={visibleAll} ref={element => { if (element) element.indeterminate = matches.some(({ index }) => chosen.has(index)) && !visibleAll; }} onChange={event => selectVisible(event.target.checked)} /><span>{t(settings, 'File name', 'Имя файла')}</span></label><span>{t(settings, 'Size', 'Размер')}</span></div>
    <div ref={scroll} className="add-file-scroll" style={{ height: Math.min(viewport, Math.max(rowHeight, matches.length * rowHeight)) }} onScroll={event => { if (virtual) setScrollTop(event.currentTarget.scrollTop); }}>
      {virtual && <div style={{ height: start * rowHeight }} />}
      {matches.slice(start, end).map(({ file, index }) => <label key={index} className={`add-file-row ${chosen.has(index) ? 'chosen' : ''}`} title={outputFile(destination, createSubfolder, folderName, file.name)}><input type="checkbox" aria-label={`${t(settings, 'Download', 'Скачать')} ${file.name}`} checked={chosen.has(index)} onChange={() => toggle(index)} /><File size={15} /><span>{file.name}</span><span>{formatBytes(file.size)}</span></label>)}
      {virtual && <div style={{ height: (matches.length - end) * rowHeight }} />}
      {!matches.length && <div className="add-file-empty">{t(settings, 'No matching files.', 'Нет подходящих файлов.')}</div>}
    </div>
    <div className="add-files-summary"><span>{t(settings, 'Selected', 'Выбрано')} <strong>{selected.length} / {files.length}</strong></span><span><strong>{formatBytes(selectedSize)}</strong> / {formatBytes(total)}</span></div>
    {!selected.length && <div className="selection-warning">{t(settings, 'Select at least one file to continue.', 'Выберите хотя бы один файл, чтобы продолжить.')}</div>}
  </section>;
}
