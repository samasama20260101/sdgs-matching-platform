// 支える側の画面。文字の大きさを、相談する側と分ける(globals.css の data-side、#219)
export default function SupportLayout({ children }: { children: React.ReactNode }) {
  return <div data-side="support" className="contents">{children}</div>
}
