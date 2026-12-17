import type { AssistantAttachment } from '../types';

export interface ClientAssistantAttachment extends AssistantAttachment {
  rawFile?: File;
}

const TEXT_EXTENSIONS = /\.(txt|md|srt|vtt|ass|csv|json|xml|sub)$/i;
const MAX_MEDIA_BYTES = 32 * 1024 * 1024; // 32 MB inline binary limit for server payload

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Não foi possível ler o arquivo "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

export async function readFileAsAssistantAttachment(
  file: File,
): Promise<ClientAssistantAttachment> {
  const isText =
    file.type.startsWith('text/') ||
    file.type === 'application/json' ||
    TEXT_EXTENSIONS.test(file.name);

  if (isText) {
    const rawText = await file.text();
    return {
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: file.name,
      mimeType: file.type || 'text/plain',
      sizeBytes: file.size,
      kind: 'text',
      textContent: rawText.slice(0, 45000),
      rawFile: file,
    };
  }

  if (file.size > MAX_MEDIA_BYTES) {
    throw new Error(
      `O arquivo "${file.name}" tem ${formatFileSize(file.size)}. Para enviar direto para a IA, use arquivos de até 32 MB (ou abra vídeos maiores em Importar Vídeo).`,
    );
  }

  const kind: AssistantAttachment['kind'] = file.type.startsWith('video/')
    ? 'video'
    : file.type.startsWith('audio/')
      ? 'audio'
      : file.type.startsWith('image/')
        ? 'image'
        : 'text';

  const mimeType =
    file.type ||
    (kind === 'video'
      ? 'video/mp4'
      : kind === 'audio'
        ? 'audio/mpeg'
        : kind === 'image'
          ? 'image/png'
          : 'application/octet-stream');

  const base64Data = await readAsBase64(file);

  return {
    id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: file.name,
    mimeType,
    sizeBytes: file.size,
    kind,
    base64Data,
    rawFile: file,
  };
}
