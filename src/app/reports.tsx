import { useCallback, useState } from 'react';
import { View, Text, ScrollView } from 'react-native';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  Screen, Card, SectionTitle, Button, Skeleton, EmptyState, ErrorState, useTheme, spacing, radius, toneColors,
} from '@/components/ui';
import { useDelayedFlag } from '@/hooks/use-loading-state';
import { formatMoney, formatPeriod } from '@/lib/domain';
import { generateMonthlyReport, generateYearlyReport, type MonthlyReport, type YearlyReport } from '@/services/reports';

export default function ReportsScreen() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [view, setView] = useState<'yearly' | 'monthly'>('yearly');
  const [year, setYear] = useState(new Date().getFullYear());
  const [month, setMonth] = useState(`${year}-${String(new Date().getMonth() + 1).padStart(2, '0')}`);
  const [yearlyData, setYearlyData] = useState<YearlyReport | null>(null);
  const [monthlyData, setMonthlyData] = useState<MonthlyReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const showLoading = useDelayedFlag(loading);

  const loadYearlyReport = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const data = await generateYearlyReport(year);
      setYearlyData(data);
    } catch (e) {
      console.error('Error loading yearly report:', e);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [year]);

  const loadMonthlyReport = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const data = await generateMonthlyReport(month);
      setMonthlyData(data);
    } catch (e) {
      console.error('Error loading monthly report:', e);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [month]);

  return (
    <>
      <Stack.Screen
        options={{
          title: tr('reports.title'),
          headerBackTitle: tr('common.back'),
          headerStyle: { backgroundColor: t.card },
          headerTintColor: t.primary,
          headerTitleStyle: { color: t.text, fontWeight: '800' },
          headerShadowVisible: false,
        }}
      />
      <Screen>
        <ScrollView contentContainerStyle={{ padding: spacing.xl, paddingBottom: 48 }} showsVerticalScrollIndicator={false}>
          {/* View selector */}
          <View style={{ flexDirection: 'row', gap: spacing.md, marginBottom: spacing.lg }}>
            <Button
              label={tr('reports.yearly')}
              variant={view === 'yearly' ? 'primary' : 'secondary'}
              onPress={() => { setView('yearly'); setError(false); }}
              fullWidth
            />
            <Button
              label={tr('reports.monthly')}
              variant={view === 'monthly' ? 'primary' : 'secondary'}
              onPress={() => { setView('monthly'); setError(false); }}
              fullWidth
            />
          </View>

          {view === 'yearly' ? (
            <>
              {/* Year selector */}
              <View style={{ flexDirection: 'row', gap: spacing.md, marginBottom: spacing.lg }}>
                <Button
                  label="←"
                  variant="secondary"
                  onPress={() => setYear(year - 1)}
                  style={{ width: 50 }}
                />
                <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                  <Text style={{ fontSize: 18, fontWeight: '800', color: t.text }}>{year}</Text>
                </View>
                <Button
                  label="→"
                  variant="secondary"
                  onPress={() => setYear(year + 1)}
                  style={{ width: 50 }}
                />
              </View>

              <Button label={tr('reports.loadReport')} onPress={loadYearlyReport} fullWidth style={{ marginBottom: spacing.lg }} />

              {error ? (
                <ErrorState message={tr('reports.loadFailed')} onRetry={loadYearlyReport} />
              ) : showLoading ? (
                <ReportSkeleton />
              ) : yearlyData ? (
                <>
                  <SectionTitle>{tr('reports.yearlySummary', { year })}</SectionTitle>
                  <Card style={{ marginBottom: spacing.lg }}>
                    <StatRow label={tr('reports.expectedIncome')} value={formatMoney(yearlyData.totalIncome)} />
                    <StatRow label={tr('reports.collected')} value={formatMoney(yearlyData.totalCollected)} tone="success" />
                    <StatRow label={tr('reports.outstanding')} value={formatMoney(yearlyData.totalOutstanding)} tone={yearlyData.totalOutstanding > 0 ? 'warning' : 'success'} />
                  </Card>

                  <SectionTitle>{tr('reports.byMonth')}</SectionTitle>
                  {yearlyData.months.map((monthReport) => (
                    <Card key={monthReport.period} style={{ marginBottom: spacing.md }}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.md }}>
                        <Text style={{ fontSize: 15, fontWeight: '700', color: t.text }}>
                          {formatPeriod(monthReport.period)}
                        </Text>
                        <View style={{ alignItems: 'flex-end' }}>
                          <Text style={{ fontSize: 15, fontWeight: '700', color: t.text }}>
                            {formatMoney(monthReport.collected)} / {formatMoney(monthReport.income)}
                          </Text>
                          <Text style={{ fontSize: 12, color: t.textMuted, marginTop: 2 }}>
                            {monthReport.outstanding > 0 ? tr('reports.outstandingAmount', { amount: formatMoney(monthReport.outstanding) }) : tr('reports.collected')}
                          </Text>
                        </View>
                      </View>
                    </Card>
                  ))}
                </>
              ) : (
                <EmptyState icon="📊" title={tr('reports.pickYearTitle')} message={tr('reports.pickYearMessage')} />
              )}
            </>
          ) : (
            <>
              {/* Month selector */}
              <View style={{ flexDirection: 'row', gap: spacing.md, marginBottom: spacing.lg }}>
                <Button
                  label="←"
                  variant="secondary"
                  onPress={() => {
                    const [y, m] = month.split('-').map(Number);
                    const prev = new Date(y, m - 2);
                    setMonth(`${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`);
                  }}
                  style={{ width: 50 }}
                />
                <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                  <Text style={{ fontSize: 16, fontWeight: '800', color: t.text }}>
                    {formatPeriod(month)}
                  </Text>
                </View>
                <Button
                  label="→"
                  variant="secondary"
                  onPress={() => {
                    const [y, m] = month.split('-').map(Number);
                    const next = new Date(y, m);
                    setMonth(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`);
                  }}
                  style={{ width: 50 }}
                />
              </View>

              <Button label={tr('reports.loadReport')} onPress={loadMonthlyReport} fullWidth style={{ marginBottom: spacing.lg }} />

              {error ? (
                <ErrorState message={tr('reports.loadFailed')} onRetry={loadMonthlyReport} />
              ) : showLoading ? (
                <ReportSkeleton />
              ) : monthlyData ? (
                <>
                  <SectionTitle>{tr('reports.monthlySummary')}</SectionTitle>
                  <Card style={{ marginBottom: spacing.lg }}>
                    <StatRow label={tr('reports.expectedIncome')} value={formatMoney(monthlyData.income)} />
                    <StatRow label={tr('reports.collected')} value={formatMoney(monthlyData.collected)} tone="success" />
                    <StatRow label={tr('reports.outstanding')} value={formatMoney(monthlyData.outstanding)} tone={monthlyData.outstanding > 0 ? 'warning' : 'success'} />
                  </Card>

                  <SectionTitle>{tr('reports.byProperty')}</SectionTitle>
                  {monthlyData.propertyBreakdown.map((prop) => (
                    <Card key={prop.propertyId} style={{ marginBottom: spacing.md }}>
                      <View style={{ marginBottom: spacing.md }}>
                        <Text style={{ fontSize: 14, fontWeight: '700', color: t.text }}>
                          {prop.propertyName}
                        </Text>
                      </View>
                      <StatRow label={tr('reports.rent')} value={formatMoney(prop.rentAmount)} />
                      <StatRow label={tr('reports.collected')} value={formatMoney(prop.collected)} tone="success" />
                      <StatRow label={tr('reports.outstanding')} value={formatMoney(prop.outstanding)} tone={prop.outstanding > 0 ? 'warning' : 'success'} />
                    </Card>
                  ))}
                </>
              ) : (
                <EmptyState icon="📊" title={tr('reports.pickMonthTitle')} message={tr('reports.pickMonthMessage')} />
              )}
            </>
          )}
        </ScrollView>
      </Screen>
    </>
  );
}

function ReportSkeleton() {
  return (
    <View style={{ gap: spacing.md }}>
      <Skeleton height={96} style={{ borderRadius: radius.lg }} />
      <Skeleton height={64} style={{ borderRadius: radius.lg }} />
      <Skeleton height={64} style={{ borderRadius: radius.lg }} />
    </View>
  );
}

function StatRow({ label, value, tone = 'primary' }: { label: string; value: string; tone?: 'primary' | 'success' | 'warning' }) {
  const t = useTheme();
  const color = toneColors(t, tone).fg;
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: spacing.sm }}>
      <Text style={{ fontSize: 14, color: t.textSecondary }}>{label}</Text>
      <Text style={{ fontSize: 15, fontWeight: '700', color }}>{value}</Text>
    </View>
  );
}
