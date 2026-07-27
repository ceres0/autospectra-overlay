import { useEffect, useState } from 'react';
import { useProcessFiles, type FilesParsedHandler } from './FileUpload';

function hasFilePayload(e: DragEvent): boolean {
  // Curve-list internal drags use custom types (application/x-*) and never
  // include 'Files', so this cleanly separates OS file drags from row drags.
  return !!e.dataTransfer?.types?.includes('Files');
}

/**
 * Window-level file drop: drag files anywhere in the app to import. Shows a
 * full-screen overlay while a file drag is in progress. The overlay itself is
 * pointer-events-none so the window-level drop listener remains the target.
 */
export default function FileDropOverlay({ onFilesParsed }: { onFilesParsed: FilesParsedHandler }) {
  const processFiles = useProcessFiles(onFilesParsed);
  const [active, setActive] = useState(false);

  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      if (!hasFilePayload(e)) return;
      e.preventDefault();
      setActive(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!hasFilePayload(e)) return;
      e.preventDefault();
    };
    const onDragLeave = (e: DragEvent) => {
      // relatedTarget is null when the drag leaves the window entirely.
      if (!e.relatedTarget) setActive(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFilePayload(e)) return;
      e.preventDefault();
      setActive(false);
      if (e.dataTransfer?.files?.length) processFiles(e.dataTransfer.files);
    };
    const onDragEnd = () => setActive(false);

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('dragend', onDragEnd);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('dragend', onDragEnd);
    };
  }, [processFiles]);

  if (!active) return null;

  return (
    <div className="fixed inset-0 z-[100] pointer-events-none bg-accent-subtle/60 backdrop-blur-[1px] flex items-center justify-center">
      <div className="border-2 border-dashed border-accent rounded-xl px-8 py-6 bg-surface-raised shadow-overlay">
        <p className="text-sm text-ink font-medium">松开以导入数据文件</p>
        <p className="text-xs text-ink-faint mt-1">支持 .arw / .txt / .csv / .asc / .cdf</p>
      </div>
    </div>
  );
}
