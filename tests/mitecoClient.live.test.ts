import { describe, it, expect } from 'vitest';
import {
  extractFuelPrices,
  fetchAllStations,
  fetchMunicipalities,
  fetchProvinces,
  fetchStationsByProvince,
} from '../src/services/mitecoClient';

const runLive = process.env.RUN_LIVE_MITECO_TESTS === '1';

describe.runIf(runLive)('mitecoClient — Live MITECO API integration verification', () => {
  it('fetches live EstacionesTerrestres/ with valid schema and prices', async () => {
    const { fecha, stations } = await fetchAllStations({ timeoutMs: 25000, maxRetries: 1 });
    expect(fecha).toBeTruthy();
    expect(stations.length).toBeGreaterThan(5000);
    const sample = stations.find((s) => s['Precio Gasolina 95 E5'] && s['Precio Gasoleo A']);
    expect(sample).toBeDefined();
    const prices = extractFuelPrices(sample!);
    expect(prices.price95).toBeGreaterThan(0.5);
    expect(prices.priceDiesel).toBeGreaterThan(0.5);
  }, 30000);

  it('fetches live Provincias, Municipios, and FiltroProvincia/46', async () => {
    const [provinces, municipalities, valencia] = await Promise.all([
      fetchProvinces({ timeoutMs: 15000, maxRetries: 1 }),
      fetchMunicipalities({ timeoutMs: 15000, maxRetries: 1 }),
      fetchStationsByProvince('46', { timeoutMs: 15000, maxRetries: 1 }),
    ]);

    expect(provinces.length).toBeGreaterThanOrEqual(50);
    expect(municipalities.length).toBeGreaterThan(8000);
    expect(valencia.stations.length).toBeGreaterThan(400);
  }, 30000);
});
