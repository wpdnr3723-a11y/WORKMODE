import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "kr.jeonseguard.incheon",
  appName: "전세안심",
  webDir: "out",
  plugins: {
    LocalNotifications: { iconColor: "#1f5fbf" },
  },
};

export default config;
