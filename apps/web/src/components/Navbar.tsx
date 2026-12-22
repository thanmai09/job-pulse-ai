"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Bot, Briefcase, LogOut, User } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

interface NavbarProps {
  userEmail: string;
  onOpenRag?: () => void;
}

export function Navbar({ userEmail, onOpenRag }: NavbarProps) {
  const pathname = usePathname();
  const router = useRouter();

  async function handleSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2 font-semibold text-slate-900">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <Briefcase className="h-4 w-4" />
            </span>
            <span>JobPulse AI</span>
          </Link>

          <nav className="flex items-center gap-1 text-sm">
            <Link
              href="/"
              className={`rounded-md px-3 py-1.5 font-medium transition ${
                pathname === "/"
                  ? "bg-indigo-50 text-indigo-700"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              Dashboard
            </Link>
            <Link
              href="/profile"
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition ${
                pathname === "/profile"
                  ? "bg-indigo-50 text-indigo-700"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              <User className="h-3.5 w-3.5" />
              Profile
            </Link>
          </nav>
        </div>

        <div className="flex items-center gap-3">
          {onOpenRag && (
            <button
              type="button"
              onClick={onOpenRag}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-700"
            >
              <Bot className="h-4 w-4" />
              <span>Ask AI</span>
            </button>
          )}
          <span className="hidden text-xs text-slate-500 md:inline">{userEmail}</span>
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
            title="Sign out"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </div>
    </header>
  );
}
