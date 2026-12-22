import { useEffect, useState } from 'react';
import { Download, ExternalLink, FileText, Loader2 } from 'lucide-react';
import { Modal } from './Modal';
import { Button } from './Button';
import { apiCall } from '../../utils/helpers';

export interface PreviewableDocument {
  name: string;
  type: string;
  filePath?: string;
  docLabel?: string;
}

interface DocumentPreviewModalProps {
  doc: PreviewableDocument | null;
  onClose: () => void;
  loadDataUrl?: (doc: PreviewableDocument) => Promise<string>;
  onDownload?: (doc: PreviewableDocument) => void | Promise<void>;
  onOpenExternal?: (doc: PreviewableDocument) => void | Promise<void>;
}

function isImageDoc(name: string, resolvedUrl: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.png') ||
    lower.endsWith('.webp') ||
    resolvedUrl.startsWith('data:image/')
  );
}

function isPdfDoc(name: string, resolvedUrl: string): boolean {
  return name.toLowerCase().endsWith('.pdf') || resolvedUrl.startsWith('data:application/pdf');
}

/**
 * Shared modal to preview both legacy base64 data URLs and local disk-stored documents.
 */
export function DocumentPreviewModal({
  doc,
  onClose,
  loadDataUrl,
  onDownload,
  onOpenExternal,
}: DocumentPreviewModalProps) {
  const [resolvedUrl, setResolvedUrl] = useState<string>('');
  const [loading, setLoading] = useState(false);

  const rawPath = doc?.filePath || '';
  const isLocalPath = Boolean(rawPath) && !rawPath.startsWith('data:');

  useEffect(() => {
    let cancelled = false;
    if (!doc) {
      setResolvedUrl('');
      setLoading(false);
      return;
    }

    if (loadDataUrl) {
      setLoading(true);
      setResolvedUrl('');
      loadDataUrl(doc)
        .then((dataUrl) => {
          if (!cancelled) setResolvedUrl(dataUrl);
        })
        .catch(() => {
          if (!cancelled) setResolvedUrl('');
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    if (!rawPath) {
      setResolvedUrl('');
      setLoading(false);
      return;
    }

    if (!isLocalPath) {
      setResolvedUrl(rawPath);
      setLoading(false);
      return;
    }

    setLoading(true);
    setResolvedUrl('');
    apiCall<string>(() => window.api.files.readDataUrl(rawPath))
      .then((dataUrl) => {
        if (!cancelled) setResolvedUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setResolvedUrl('');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [doc, rawPath, isLocalPath, loadDataUrl]);

  const handleOpenExternal = async () => {
    if (!doc) return;
    if (onOpenExternal) {
      await onOpenExternal(doc);
      return;
    }
    if (!rawPath || !isLocalPath) return;
    try {
      await apiCall(() => window.api.files.open(rawPath));
    } catch {
      // Handled gracefully if file is missing or OS cannot open it
    }
  };

  return (
    <Modal
      isOpen={!!doc}
      onClose={onClose}
      title={doc ? `${doc.docLabel || doc.type} — ${doc.name}` : 'Document Preview'}
      size="xl"
    >
      {doc && (
        <div className="space-y-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-14 text-ink-muted gap-2">
              <Loader2 className="w-6 h-6 animate-spin text-primary" />
              <p className="text-sm">Loading document from local storage...</p>
            </div>
          ) : resolvedUrl ? (
            isImageDoc(doc.name, resolvedUrl) ? (
              <div className="flex justify-center bg-surface-muted border border-subtle rounded-xl p-3 max-h-[65vh] overflow-auto">
                <img
                  src={resolvedUrl}
                  alt={doc.name}
                  className="max-w-full max-h-[60vh] object-contain rounded-lg"
                />
              </div>
            ) : isPdfDoc(doc.name, resolvedUrl) ? (
              <div className="w-full h-[65vh] bg-surface-muted border border-subtle rounded-xl overflow-hidden">
                <embed src={resolvedUrl} type="application/pdf" className="w-full h-full" />
              </div>
            ) : (
              <div className="text-center py-10 text-ink-muted">
                <FileText className="w-12 h-12 mx-auto mb-2 text-ink-muted" />
                <p className="font-semibold text-ink">{doc.name}</p>
                <p className="text-xs mt-1">
                  Preview not available for this file format. Download or open it with your system app.
                </p>
              </div>
            )
          ) : (
            <div className="text-center py-10 text-ink-muted">
              <FileText className="w-12 h-12 mx-auto mb-2 text-ink-muted" />
              <p className="text-sm">Document file could not be loaded from disk.</p>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-subtle">
            {(isLocalPath || onOpenExternal) && (
              <Button variant="secondary" onClick={handleOpenExternal}>
                <ExternalLink className="w-4 h-4" /> Open in Default App
              </Button>
            )}
            {onDownload ? (
              <Button onClick={() => onDownload(doc)}>
                <Download className="w-4 h-4" /> Download
              </Button>
            ) : resolvedUrl ? (
              <a
                href={resolvedUrl}
                download={doc.name}
                className="btn-primary"
              >
                <Download className="w-4 h-4" /> Download
              </a>
            ) : null}
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
