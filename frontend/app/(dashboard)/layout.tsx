import { DemoNotice } from "@/components/DemoNotice";
import { Sidebar } from "@/components/Sidebar";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      <Sidebar />
      <main className="lg:pl-56">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:py-8">
          <DemoNotice />
          {children}
        </div>
      </main>
    </div>
  );
}
