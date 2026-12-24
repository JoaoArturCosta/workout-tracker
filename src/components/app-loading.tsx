import { Loader2, Dumbbell } from "lucide-react";

/** Has no text to translate: it also shows where the language is unknown. */
export function AppLoading() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="text-center space-y-4">
        <div className="flex items-center justify-center">
          <div className="relative">
            <Dumbbell className="h-12 w-12 text-primary" />
            <Loader2 className="h-6 w-6 text-primary/60 animate-spin absolute -top-1 -right-1" />
          </div>
        </div>
        {/* eslint-disable-next-line no-restricted-syntax -- the brand */}
        <h2 className="text-xl font-semibold">Workout Tracker</h2>
        <div className="w-48 h-1 bg-muted rounded-full mx-auto overflow-hidden">
          <div
            className="h-full bg-primary rounded-full animate-pulse"
            style={{
              animationDuration: "1.5s",
              width: "60%",
            }}
          />
        </div>
      </div>
    </div>
  );
}
