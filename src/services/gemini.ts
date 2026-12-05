const ADVICE_ENDPOINT = '/.netlify/functions/gemini-advice';
const REQUEST_TIMEOUT_MS = 12000;

export const getGeminiAdvice = async (
  poblacion: string,
  precioActual: number,
  precioPrediccion: number,
  estacionNombre: string,
  estacionDireccion: string,
  carModel?: string,
  carConsumo?: number
): Promise<string> => {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(ADVICE_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        poblacion,
        precioActual,
        precioPrediccion,
        estacionNombre,
        estacionDireccion,
        carModel,
        carConsumo,
      }),
      signal: controller.signal,
    });

    const data = await response.json().catch(() => null);
    if (data && typeof data.advice === 'string' && data.advice.trim()) {
      return data.advice.trim();
    }

    if (!response.ok) {
      return 'La API está saturada, pero te recomendamos la estación mencionada arriba.';
    }

    return '¡Ahorra combustible hoy mismo!';
  } catch (error) {
    console.warn('⚠️ [Gemini] Error al solicitar consejo al servidor:', error instanceof Error ? error.message : 'Error de red');
    return 'La API está saturada, pero te recomendamos la estación mencionada arriba.';
  } finally {
    window.clearTimeout(timer);
  }
};
