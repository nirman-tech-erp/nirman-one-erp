"use client";
import { createContext, useContext } from "react";

export type Role = "OWNER_ADMIN" | "PROJECT_MANAGER" | "SITE_ENGINEER";

export interface Me {
  userId: string;
  name: string;
  email: string;
  companyName: string | null;
  role: Role;
  roleLabel: string;
  seesAllProjects: boolean;
  seesPrices: boolean;
  projects: Array<{ id: string; code: string; name: string; city: string | null }>;
  canAddPeople: boolean;
  canManageTeam: boolean;
  /** Fetch /me again, e.g. after the Owner creates a project. */
  reload: () => void;
}

export const MeContext = createContext<Me | null>(null);

/** The signed-in person. Only usable inside the signed-in part of the app. */
export function useMe(): Me {
  const me = useContext(MeContext);
  if (!me) throw new Error("useMe() used outside the signed-in layout");
  return me;
}

/** Where each role lands after signing in. */
export const HOME: Record<Role, string> = {
  OWNER_ADMIN: "/projects",
  PROJECT_MANAGER: "/projects",
  SITE_ENGINEER: "/site",
};

export const isOwner = (me: Me) => me.role === "OWNER_ADMIN";
export const isEngineer = (me: Me) => me.role === "SITE_ENGINEER";

export const ROLE_OPTIONS: Array<{ value: Role; label: string; hint: string }> = [
  { value: "PROJECT_MANAGER", label: "Project Manager", hint: "Runs the projects you pick, including their money" },
  { value: "SITE_ENGINEER", label: "Site Engineer", hint: "Works on the projects you pick — no prices" },
  { value: "OWNER_ADMIN", label: "Owner", hint: "Sees and controls everything" },
];
