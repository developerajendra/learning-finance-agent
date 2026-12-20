export function ChatLogo({ size = 22 }: { size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M8 4h8a6 6 0 0 1 6 6v3a6 6 0 0 1-6 6h-5l-5 3v-3.35A6 6 0 0 1 2 13v-3a6 6 0 0 1 6-6Z" />
    <path d="m7 14 3.5-3.5 3 2L17 9" />
  </svg>;
}
