"use client";

import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";

const formatLKR = (amount: number) => {
  const rounded = Math.round((amount || 0) * 100) / 100;
  const hasDecimals = Math.abs(rounded) % 1 !== 0;
  const num = new Intl.NumberFormat("en-LK", {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(rounded);
  return `${num} LKR`;
};

export interface DashboardIncomeExpenseChartProps {
  data: any[];
}

export default function DashboardIncomeExpenseChart({ data }: DashboardIncomeExpenseChartProps) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 10, right: 10, left: 15, bottom: 0 }}>
        <defs>
          <linearGradient id="dashIncomeGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
            <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
          </linearGradient>
          <linearGradient id="dashExpenseGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.35} />
            <stop offset="95%" stopColor="#f43f5e" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="rgba(150,150,150,0.15)" vertical={false} />
        <XAxis dataKey="name" stroke="#9ca3af" fontSize={12} tickLine={false} axisLine={false} />
        <YAxis
          stroke="#9ca3af"
          fontSize={12}
          tickLine={false}
          axisLine={false}
          tickFormatter={(value) => {
            if (value >= 1000000) return `LKR ${value / 1000000}M`;
            if (value >= 1000) return `LKR ${value / 1000}k`;
            return `LKR ${value}`;
          }}
        />
        <Tooltip
          content={({ active, payload, label }: any) => {
            if (active && payload && payload.length) {
              const inc = payload.find((p: any) => p.dataKey === "income")?.value || 0;
              const exp = payload.find((p: any) => p.dataKey === "expenses")?.value || 0;
              const profit = inc - exp;
              return (
                <div className="bg-[#0a0a0f]/95 border border-white/10 rounded-2xl p-3.5 shadow-2xl backdrop-blur-xl text-xs space-y-2">
                  <p className="font-semibold text-gray-400">{label}</p>
                  <div className="flex items-center gap-4 text-xs font-medium">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-[#10b981]" />
                      <span className="text-gray-400">INC:</span>
                      <span className="font-semibold text-white tabular-nums">{formatLKR(inc)}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-[#f43f5e]" />
                      <span className="text-gray-400">EXP:</span>
                      <span className="font-semibold text-white tabular-nums">{formatLKR(exp)}</span>
                    </div>
                  </div>
                  <div className="pt-2 border-t border-white/10 flex justify-between items-center gap-4">
                    <span className="text-gray-400">Net Profit:</span>
                    <span
                      className="font-semibold tabular-nums"
                      style={{ color: profit >= 0 ? "#10b981" : "#f43f5e" }}
                    >
                      {profit >= 0 ? "+" : ""}
                      {formatLKR(profit)}
                    </span>
                  </div>
                </div>
              );
            }
            return null;
          }}
        />
        <Legend
          verticalAlign="top"
          align="right"
          iconType="circle"
          wrapperStyle={{ fontSize: "12px", paddingBottom: "10px" }}
        />
        <Area
          type="monotone"
          dataKey="income"
          name="Income"
          stroke="#10b981"
          strokeWidth={2}
          fill="url(#dashIncomeGrad)"
          fillOpacity={1}
        />
        <Area
          type="monotone"
          dataKey="expenses"
          name="Expenses"
          stroke="#f43f5e"
          strokeWidth={2}
          fill="url(#dashExpenseGrad)"
          fillOpacity={1}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
