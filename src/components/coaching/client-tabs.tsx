import { useState, type ComponentType } from "react";
import { useTranslations } from "use-intl";

import { CheckinsTab } from "@/components/checkins/checkins-tab";
import { ProfileTab } from "@/components/coaching/profile-tab";
import { ProgrammeTab } from "@/components/coaching/programme-tab";
import { TrainingTab } from "@/components/coaching/training-tab";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type en from "@/messages/en.json";

export interface ClientTab {
  id: string;
  label: keyof typeof en.client;
  Panel: ComponentType<PanelProps>;
}

interface PanelProps {
  clientId: string;
  /** The week whose targets the coach came to set. */
  targetsWeek?: string;
}

/**
 * What a coach sees of a client, below the header. To add a tab, add its
 * component here. The first one is open at the start, unless the address names another.
 */
const CLIENT_TABS: readonly ClientTab[] = [
  { id: "programme", label: "programme", Panel: ProgrammeTab },
  { id: "training", label: "training", Panel: TrainingTab },
  { id: "profile", label: "profile", Panel: ProfileTab },
  { id: "checkins", label: "checkins", Panel: CheckinsTab },
];

export function ClientTabs({
  tab,
  tabs = CLIENT_TABS,
  ...panel
}: PanelProps & {
  /** The one to open at the start. */
  tab?: string;
  tabs?: readonly ClientTab[];
}) {
  const t = useTranslations("client");
  // A panel opens when its tab is first chosen, so the page does not start with
  // every query. Then it stays, hidden, with what the coach typed in it.
  const [opened, setOpened] = useState<readonly string[]>([]);
  if (tabs.length === 0) return null;
  const initial = tabs.find(({ id }) => id === tab) ?? tabs[0];
  return (
    <Tabs
      defaultValue={initial.id}
      onValueChange={(id) => {
        if (id && !opened.includes(id)) setOpened([...opened, id]);
      }}
    >
      <TabsList className="max-w-full justify-start overflow-x-auto">
        {tabs.map(({ id, label }) => (
          <TabsTrigger key={id} value={id}>
            {t(label)}
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map(({ id, Panel }) => (
        <TabsContent
          key={id}
          value={id}
          keepMounted={id === initial.id || opened.includes(id)}
        >
          <Panel {...panel} />
        </TabsContent>
      ))}
    </Tabs>
  );
}
