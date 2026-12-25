export type ThemeMode = "dark" | "light";

export function getChartTheme(theme: ThemeMode) {
  const isDark = theme === "dark";
  return {
    isDark,
    gain: isDark ? "#4ADE80" : "#15803D",
    loss: isDark ? "#F87171" : "#B91C1C",
    grid: isDark ? "#303030" : "#E2E2E2",
    axisTick: isDark ? "#ABABAB" : "#474747",
    referenceLine: isDark ? "#777777" : "#5E5E5E",
    benchmarkLine: isDark ? "#919191" : "#777777",
    dotStroke: isDark ? "#1F1F1F" : "#FFFFFF",
    donutDivider: isDark ? "#1F1F1F" : "#FFFFFF",
    primaryBar: isDark ? "#E2E2E2" : "#1B1B1B",
    secondaryBar: isDark ? "#777777" : "#919191",
    grayscaleRamp: isDark
      ? ["#E2E2E2", "#ABABAB", "#919191", "#777777", "#5E5E5E", "#474747", "#353535"]
      : ["#1B1B1B", "#474747", "#5E5E5E", "#777777", "#919191", "#ABABAB", "#C6C6C6"],
    brokerLineDash: ["", "5 4", "2 3", "8 3", "2 2"] as const,
    tooltipStyle: {
      borderRadius: 12,
      border: isDark ? "1px solid #303030" : "1px solid #C6C6C6",
      backgroundColor: isDark ? "#353535" : "#FFFFFF",
      color: isDark ? "#E2E2E2" : "#1B1B1B",
      boxShadow: isDark ? "none" : "0 2px 8px rgba(0, 0, 0, 0.06)",
      fontSize: 12,
      fontFamily: '"Inter", sans-serif',
      padding: "10px 12px",
    },
    tooltipItemStyle: {
      color: isDark ? "#E2E2E2" : "#1B1B1B",
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: 12,
    },
    tooltipLabelStyle: {
      color: isDark ? "#ABABAB" : "#474747",
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: 11,
      marginBottom: 4,
    },
    axisFont: {
      fontSize: 11,
      fontFamily: '"JetBrains Mono", monospace',
      fill: isDark ? "#ABABAB" : "#474747",
    },
  };
}
