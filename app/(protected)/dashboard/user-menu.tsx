"use client";

import { useState } from "react";
import Link from "next/link";
import { LogOut, User } from "lucide-react";
import { toast } from "sonner";
import { authClient } from "@/lib/auth-client";
import { getRootUrl } from "@/lib/tenant-host";
import { Avatar, AvatarFallback } from "@/app/_components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/app/_components/ui/dropdown-menu";

function initialsOf(name: string) {
  return (
    name
      .trim()
      .split(/\s+/)
      .map((part) => part[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || "?"
  );
}

/** Avatar na topbar. Em telas largas mostra nome e e-mail ao lado, como no
 *  template; o tema agora tem botão próprio (ThemeToggle). */
export function UserMenu({
  name,
  email,
  roleLabel,
  profileLabel,
  signOutLabel,
  signingOutLabel,
  signOutErrorFallback,
}: {
  name: string;
  email: string;
  roleLabel: string;
  profileLabel: string;
  signOutLabel: string;
  signingOutLabel: string;
  signOutErrorFallback: string;
}) {
  const [pending, setPending] = useState(false);

  async function signOut() {
    setPending(true);
    const result = await authClient.signOut();
    if (result.error) {
      toast.error(result.error.message ?? signOutErrorFallback);
      setPending(false);
      return;
    }
    window.location.assign(getRootUrl("/sign-in"));
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={name}
          className="fy-focus flex items-center gap-3 rounded-full py-0.5 pl-0.5 pr-0.5 text-left xl:pr-3"
        >
          <Avatar className="size-11 sm:size-12">
            <AvatarFallback className="bg-[#f4c9b4] text-[15px] font-semibold tracking-[0.02em] text-[rgb(19_26_21/0.78)]">
              {initialsOf(name)}
            </AvatarFallback>
          </Avatar>
          <span className="hidden min-w-0 xl:grid">
            <span className="max-w-[180px] truncate text-[15px] leading-tight font-medium">{name}</span>
            <span className="max-w-[180px] truncate text-[13px] text-muted-foreground">{roleLabel}</span>
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="bottom" className="w-60 rounded-[16px] border-0 p-1.5 shadow-[var(--fy-pop)]">
        <DropdownMenuLabel className="grid font-normal">
          <span className="truncate font-semibold text-foreground">{name}</span>
          <span className="truncate text-muted-foreground">{email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/dashboard/profile">
            <User className="size-4" />
            {profileLabel}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem
          variant="destructive"
          disabled={pending}
          onSelect={(event) => {
            event.preventDefault();
            void signOut();
          }}
        >
          <LogOut className="size-4" />
          {pending ? signingOutLabel : signOutLabel}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
