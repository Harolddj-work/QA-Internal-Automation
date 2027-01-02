export function LoadingStatus({ label }: { label: string }) {
  return <span role="status" className="sr-only">{label}</span>;
}
