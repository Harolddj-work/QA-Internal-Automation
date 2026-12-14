import { ThemeToggle } from "@/shared/components/layout/theme-toggle";

export default function SetPasswordLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <div className="workbench-login-bg relative flex min-h-screen flex-col items-center justify-center p-4 sm:p-6">
      <div className="fixed right-4 top-4 z-20 sm:right-6 sm:top-6">
        <ThemeToggle />
      </div>
      <main id="main-content" className="flex w-full justify-center">
        {children}
      </main>
    </div>
  );
}
