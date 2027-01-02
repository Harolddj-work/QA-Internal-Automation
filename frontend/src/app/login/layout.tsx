import { LoginExperience } from "@/modules/auth/components/login-experience";

export default function LoginLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return <LoginExperience>{children}</LoginExperience>;
}
