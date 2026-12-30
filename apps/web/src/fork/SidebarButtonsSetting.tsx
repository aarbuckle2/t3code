import { SIDEBAR_HIDEABLE_ITEMS, type SidebarHideableItem } from "@t3tools/contracts/settings";
import { T, useGT, Var } from "gt-react";
import { ChevronDownIcon } from "lucide-react";

import { SettingsRow } from "../components/settings/settingsLayout";
import { useSearchableSetting } from "../components/settings/settingsSearch";
import { Button } from "../components/ui/button";
import { Menu, MenuCheckboxItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { updateClientSettings, useClientSettings } from "../hooks/useSettings";

export function SidebarButtonsSetting() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const hidden = useClientSettings((settings) => settings.sidebarHiddenItems);
  const labels: Record<SidebarHideableItem, string> = {
    projects: gt`Projects`,
    pullRequests: gt`Pull requests`,
    issues: gt({ context: "sidebar link to the list of issues" })`Issues`,
    usage: gt`Usage`,
    limits: gt`Usage limits`,
  };
  const shownCount = SIDEBAR_HIDEABLE_ITEMS.length - hidden.length;
  return (
    <SettingsRow
      {...setting("navigation-entries")}
      description={
        <T>
          Choose which buttons and widgets appear in the sidebar. Search, new thread and settings
          always stay visible.
        </T>
      }
      control={
        <Menu>
          <MenuTrigger
            render={
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-between sm:w-44"
                aria-label={gt`Sidebar items: ${{ enabled: shownCount }} of ${{ total: SIDEBAR_HIDEABLE_ITEMS.length }} on`}
              />
            }
          >
            <T>
              <Var>{shownCount}</Var> of <Var>{SIDEBAR_HIDEABLE_ITEMS.length}</Var> on
            </T>
            <ChevronDownIcon aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            {SIDEBAR_HIDEABLE_ITEMS.map((item) => (
              <MenuCheckboxItem
                key={item}
                indicatorPlacement="end"
                checked={!hidden.includes(item)}
                onCheckedChange={(checked) =>
                  void updateClientSettings({
                    sidebarHiddenItems: checked
                      ? hidden.filter((value) => value !== item)
                      : [...hidden, item],
                  })
                }
              >
                {labels[item]}
              </MenuCheckboxItem>
            ))}
          </MenuPopup>
        </Menu>
      }
    />
  );
}
