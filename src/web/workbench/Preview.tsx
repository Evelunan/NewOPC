export function Preview({ ready, url }: { ready: boolean; url: string | null }) {
  if (!ready || !url) return <p className="muted">预览尚未就绪。</p>
  return <p><a href={url} target="_blank" rel="noopener noreferrer">打开预览</a></p>
}
