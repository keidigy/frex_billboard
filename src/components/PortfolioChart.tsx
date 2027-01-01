"use client";

import { useEffect, useRef } from "react";
import { init, use, graphic } from "echarts/core";
import { LineChart } from "echarts/charts";
import { GridComponent, MarkLineComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { PortfolioIndexPoint } from "@/lib/portfolio";

use([LineChart, GridComponent, MarkLineComponent, TooltipComponent, CanvasRenderer]);

const number = new Intl.NumberFormat("ko-KR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function PortfolioChart({ points }: { points: PortfolioIndexPoint[] }) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = container.current;
    if (!element || !points.length) return;
    const chart = init(element);
    const values = points.map(point => point.value);
    const min = Math.min(1000, ...values);
    const max = Math.max(1000, ...values);
    const pad = Math.max(5, (max - min) * 0.1);
    chart.setOption({
      animation: false,
      grid: { left: 54, right: 22, top: 16, bottom: 32 },
      tooltip: {
        trigger: "axis",
        confine: true,
        transitionDuration: 0,
        backgroundColor: "#152340",
        borderWidth: 0,
        padding: [10, 14],
        textStyle: { color: "#fff", fontSize: 13 },
        axisPointer: { type: "line", snap: true, lineStyle: { color: "#5787ed", type: "dashed" } },
        formatter: (items: { dataIndex: number }[]) => {
          const { date, value } = points[items[0].dataIndex];
          return date + " (KST)<br/>NPI &nbsp; <b>" + number.format(value) + "</b>";
        },
      },
      xAxis: {
        type: "category",
        data: points.map(point => point.date),
        boundaryGap: points.length === 1,
        axisTick: { show: false },
        axisLine: { lineStyle: { color: "#dbe4f1" } },
        axisLabel: { color: "#586d8c", hideOverlap: true, margin: 12,
          formatter: (date: string) => date.slice(5).replace("-", ".") },
      },
      yAxis: {
        type: "value",
        min: Math.floor(min - pad),
        max: Math.ceil(max + pad),
        splitNumber: 5,
        axisLabel: { color: "#586d8c", hideOverlap: true },
        splitLine: { lineStyle: { color: "#e6edf7", type: "dashed" } },
      },
      series: [{
        type: "line",
        data: values,
        showSymbol: points.length === 1,
        symbol: "circle",
        symbolSize: 9,
        itemStyle: { color: "#2563eb", borderColor: "#fff", borderWidth: 2 },
        lineStyle: { width: 2.5, color: "#2563eb" },
        areaStyle: {
          color: new graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: "rgba(37,99,235,0.32)" },
            { offset: 1, color: "rgba(37,99,235,0.02)" },
          ]),
        },
        markLine: {
          silent: true,
          symbol: "none",
          lineStyle: { type: "dashed", color: "#8196b6" },
          label: { formatter: "기준 1,000", position: "insideEndTop", color: "#536783" },
          data: [{ yAxis: 1000 }],
        },
      }],
    });
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(element);
    return () => {
      observer.disconnect();
      chart.dispose();
    };
  }, [points]);

  if (!points.length) return <p className="empty">표시할 NPI 데이터가 없습니다.</p>;
  return (
    <div
      ref={container}
      className="npi-chart"
      role="img"
      aria-label="일별 NPI 추이 (한국시간)"
      onClick={event => {
        if (event.nativeEvent instanceof PointerEvent && event.nativeEvent.pointerType === "touch") {
          event.stopPropagation();
        }
      }}
    />
  );
}
