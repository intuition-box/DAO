import { questAdmins } from "@/lib/constants";

/** Whether an address is a quest admin's on the network in use (glossary, Admin). */
export const isAdmin = (address: string): boolean =>
  questAdmins().includes(address.toLowerCase());
