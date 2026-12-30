import { useGT } from "gt-react";
import { EyeIcon, EyeOffIcon, PlusIcon, type LucideIcon } from "lucide-react";
import type { ComponentType } from "react";

import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../components/ui/menu";

export const SESSION_ADD_MENU_OFFERED: boolean = false;

export interface AddableComponent {
  readonly id: string;
  readonly label: string;
  readonly icon: LucideIcon | ComponentType<{ className?: string }>;
  readonly available: boolean;
  readonly onAdd: () => void;
}

/** Replaces the panel toggles: one button that adds a component beside the chat. */
export function AddComponentMenu(props: {
  readonly components: ReadonlyArray<AddableComponent>;
  readonly open: boolean;
  readonly count: number;
  readonly onToggleOpen: () => void;
}) {
  const gt = useGT();
  return (
    <div
      className="flex h-full shrink-0 items-center gap-1 [-webkit-app-region:no-drag]"
      data-panel-layout-controls
    >
      <Menu>
        <MenuTrigger
          render={
            <Button
              aria-label={gt`Add a component`}
              className="shrink-0"
              size="icon-sm"
              variant="ghost"
            />
          }
        >
          <PlusIcon className="size-4" />
        </MenuTrigger>
        <MenuPopup align="end" side="bottom" sideOffset={6}>
          {props.components.map((component) => {
            const Icon = component.icon;
            return (
              <MenuItem
                key={component.id}
                disabled={!component.available}
                onClick={component.onAdd}
              >
                <Icon />
                {component.label}
              </MenuItem>
            );
          })}
          {props.count > 0 ? (
            <>
              <MenuSeparator />
              <MenuItem onClick={props.onToggleOpen}>
                {props.open ? <EyeOffIcon /> : <EyeIcon />}
                {props.open ? gt`Hide components` : gt`Show components`}
              </MenuItem>
            </>
          ) : null}
        </MenuPopup>
      </Menu>
    </div>
  );
}
