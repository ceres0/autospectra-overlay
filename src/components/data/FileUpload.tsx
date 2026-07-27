import { useCallback, useState, useRef, type DragEvent } from 'react';
import { parseFileContent, ParseError } from '@/parser';
import { isTauri, isBinaryExt } from '@/lib/platform';
import { track } from '@/lib/track';

interface FileUploadProps {
  onFilesParsed: (results: { file: File; parsed: ReturnType<typeof parseFileContent> } | { file: File; error: string }) => void;
}

const SUPPORTED_EXTENSIONS = ['.arw', '.txt', '.csv', '.asc', '.cdf'];

export type FilesParsedHandler = FileUploadProps['onFilesParsed'];

/**
 * Shared file-ingest logic: extension filter + FileReader + parse + track.
 * Used by the upload drop-zone (below) and the window-level FileDropOverlay.
 */
export function useProcessFiles(onFilesParsed: FilesParsedHandler) {
  return useCallback(
    (files: FileList | File[]) => {
      Array.from(files).forEach((file) => {
        const ext = '.' + file.name.split('.').pop()?.toLowerCase();
        if (!SUPPORTED_EXTENSIONS.includes(ext)) {
          onFilesParsed({
            file,
            error: `不支持的文件格式：${ext}（支持 .arw, .txt, .csv, .asc, .cdf）`,
          });
          return;
        }

        const reader = new FileReader();
        reader.onload = () => {
          try {
            const isBinary = isBinaryExt(file.name);
            const content = isBinary
              ? (reader.result as ArrayBuffer)
              : (reader.result as string);
            const parsed = parseFileContent(file.name, content);
            track('file_open', { ext });
            onFilesParsed({ file, parsed });
          } catch (e) {
            const errorType = ext === '.asc' ? 'parse_asc' : ext === '.cdf' ? 'parse_cdf' : 'parse_file';
            track('error', { errorType });
            const msg = e instanceof ParseError ? e.message : `文件解析失败：${(e as Error).message}`;
            onFilesParsed({ file, error: msg });
          }
        };
        reader.onerror = () => {
          track('error', { errorType: 'read_file' });
          onFilesParsed({ file, error: '文件读取失败' });
        };
        if (isBinaryExt(file.name)) {
          reader.readAsArrayBuffer(file);
        } else {
          reader.readAsText(file);
        }
      });
    },
    [onFilesParsed],
  );
}

export default function FileUpload({ onFilesParsed }: FileUploadProps) {
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const processFiles = useProcessFiles(onFilesParsed);

  const handleDragOver = (e: DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files.length > 0) {
      processFiles(e.dataTransfer.files);
    }
  };

  const handleClick = useCallback(async () => {
    if (isTauri) {
      const { openFiles } = await import('@/lib/platform');
      const results = await openFiles({
        multiple: true,
        filters: [{ name: '色谱数据', extensions: ['arw', 'txt', 'csv', 'asc', 'cdf'] }],
      });
      for (const { name, content } of results) {
        const file = new File([content], name);
        const ext = '.' + name.split('.').pop()?.toLowerCase();
        try {
          const parsedContent = content instanceof Uint8Array ? content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength) : content;
          const parsed = parseFileContent(name, parsedContent);
          track('file_open', { ext: ext || '' });
          onFilesParsed({ file, parsed });
        } catch (e) {
          const errorType = ext === '.asc' ? 'parse_asc' : ext === '.cdf' ? 'parse_cdf' : 'parse_file';
          track('error', { errorType });
          const msg = e instanceof ParseError ? e.message : `文件解析失败：${(e as Error).message}`;
          onFilesParsed({ file, error: msg });
        }
      }
      return;
    }
    inputRef.current?.click();
  }, [onFilesParsed]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      processFiles(e.target.files);
      // Reset so the same file can be re-selected
      e.target.value = '';
    }
  };

  return (
    <div
      className={`border-2 border-dashed rounded-lg p-4 text-center cursor-pointer transition-colors ${
        isDragging
          ? 'border-accent bg-accent-subtle'
          : 'border-line-strong hover:border-ink-faint'
      }`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onClick={handleClick}
    >
      <input
        ref={inputRef}
        type="file"
        accept=".arw,.txt,.csv,.asc,.cdf"
        multiple
        className="hidden"
        onChange={handleFileChange}
      />
      <p className="text-sm text-ink-muted">
        拖拽数据文件到此处，或点击选择
      </p>
      <p className="text-xs text-ink-faint mt-1">
        支持 .arw / .txt / .csv / .asc / .cdf
      </p>
    </div>
  );
}