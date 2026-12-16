import type { ElementType } from 'react';

export type ShellUser = {
  readonly name: string;
  readonly email: string;
  readonly avatar: string;
};

export type ShellIdentity = {
  readonly name: string;
  readonly tagline: string;
  readonly logo: ElementType;
};

export type NavLink = {
  readonly title: string;
  readonly url: string;
  readonly icon?: ElementType;
  readonly badge?: string;
  /** Highlight the item for its child routes too. */
  readonly matchNested?: boolean;
  readonly items?: never;
};

export type NavCollapsible = {
  readonly title: string;
  readonly icon?: ElementType;
  readonly badge?: string;
  readonly url?: never;
  readonly items: readonly NavLink[];
};

export type NavItem = NavCollapsible | NavLink;

export type NavGroup = {
  readonly title: string;
  readonly items: readonly NavItem[];
};

export type ShellNavigation = {
  readonly user: ShellUser;
  readonly identity: ShellIdentity;
  readonly navGroups: readonly NavGroup[];
};
