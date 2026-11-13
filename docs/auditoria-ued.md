# Auditoria geométrica — mapa 3D da UED

Gerado por `scripts/planta_para_geojson.py` a partir de `assets/UED.pdf`. Referência de cada ambiente: o espaço livre entre as faces das paredes nas camadas do CAD (AR-ALV/DIV/EST-CRT), rasterizado a 5 cm. Também se compara com a área escrita no carimbo da sala.

Tolerâncias: área 2.0%, dimensões 1.0% (ou até 5 cm), IoU ≥ 0.98.

## Resumo

- Ambientes no mapa: **144**
- APROVADO: **115** · ATENÇÃO: **23** · ERRO: **6**
- Com área no carimbo: 69; dentro de 2.0% do carimbo: 51
- IoU com a planta: mínimo 0.925, mediana 0.993

## Escala, estrutura e portas por pavimento

### Térreo

- Escala: 0.029528 m por ponto do PDF, a mesma em X e Y (sem distorção por construção).
- Conferência pela área dos carimbos (19 salas): área medida / carimbo = 1.0085 (mediana) → erro linear de escala 0.43% (APROVADO, tolerância 0,5%).
- Pilares: 69; eixos da malha X 15, Y 5; vãos entre eixos X [0.93, 1.53, 3.75, 5.97, 6.57, 7.5, 7.52] m, Y [7.5, 10.0, 10.02] m.
- Portas (vão com batente nas duas pontas): 21, largura de 0.88 a 1.88 m. Sem ligar dois espaços: 6 em [[52.7, 2.4], [75.8, 13.3], [85.5, 13.3], [75.0, 14.1], [12.7, 15.7], [63.2, 33.2]].
- Área dos ambientes: 2817.3 m²; circulação: 781.8 m².

### Superior

- Escala: 0.020868 m por ponto do PDF, a mesma em X e Y (sem distorção por construção).
- Conferência pela área dos carimbos (45 salas): área medida / carimbo = 0.9935 (mediana) → erro linear de escala 0.33% (APROVADO, tolerância 0,5%).
- Pilares: 62; eixos da malha X 13, Y 5; vãos entre eixos X [0.92, 1.52, 5.98, 6.58, 7.47, 7.5] m, Y [7.5, 10.0] m.
- Portas (vão com batente nas duas pontas): 87, largura de 0.85 a 2.1 m. Sem ligar dois espaços: 13 em [[11.3, 29.3], [11.5, 29.3], [18.8, 29.3], [19.0, 29.3], [26.3, 29.3], [33.8, 29.3], [34.0, 29.3], [41.3, 29.3], [41.5, 29.3], [63.8, 29.3], [64.0, 29.3], [71.3, 29.3], [71.5, 29.3]].
- Área dos ambientes: 1967.9 m²; circulação: 745.3 m².

## Por ambiente

Áreas em m², dimensões em m (comprimento × largura do retângulo mínimo). "Planta" = espaço entre as paredes no CAD.

| Resultado | Código | Ambiente | Carimbo | Planta | Mapa | Δ carimbo | Δ planta | Planta C×L | Mapa C×L | IoU | Observações |
|---|---|---|---:|---:|---:|---:|---:|---|---|---:|---|
| ERRO | S-037 | Elevador | — | 2.54 | 2.36 | — | 7.09% | 1.95×1.92 | 1.58×1.51 | 0.9254 | área do mapa 7.09% fora da geometria da planta; dimensão 21.35% diferente da planta; IoU 0.9254 com a planta; forma desenhada à mão na configuração |
| ERRO | S-039 | Recepção | 14.0 | 14.12 | 13.98 | 0.14% | 0.99% | 6.27×4.92 | 6.19×2.27 | 0.9719 | dimensão 53.86% diferente da planta; IoU 0.9719 com a planta; espaço sem parede dividido entre dois carimbos (corte reto) |
| ERRO | S-051 | Reunião | 13.05 | 14.39 | 14.45 | 10.73% | 0.42% | 7.53×2.1 | 7.53×2.11 | 0.9921 | área 10.73% diferente do carimbo (13.05 m²) |
| ERRO | T-009 | Sala Técnica 2 | 24.35 | 16.49 | 16.47 | 32.36% | 0.12% | 4.4×3.77 | 4.37×3.78 | 0.9874 | área 32.36% diferente do carimbo (24.35 m²) |
| ERRO | T-033 | Rampa | — | 45.58 | 45.67 | — | 0.2% | 14.68×11.38 | 14.68×11.38 | 0.9455 | IoU 0.9455 com a planta; forma desenhada à mão na configuração |
| ERRO | T-068 | Sala sem nome 5 | — | 6.9 | 6.72 | — | 2.61% | 3.17×2.37 | 3.17×2.13 | 0.9695 | área do mapa 2.61% fora da geometria da planta; dimensão 10.13% diferente da planta; IoU 0.9695 com a planta; forma desenhada à mão na configuração |
| ATENÇÃO | S-033 | Sala de Reuniões | — | 29.92 | 29.85 | — | 0.23% | 6.22×5.02 | 6.08×4.93 | 0.9899 | dimensão 2.25% diferente da planta; forma desenhada à mão na configuração |
| ATENÇÃO | S-041 | Direção | 12.25 | 12.17 | 12.17 | 0.65% | 0.0% | 4.92×2.5 | 4.91×2.51 | 0.9928 | espaço sem parede dividido entre dois carimbos (corte reto) |
| ATENÇÃO | S-043 | Reunião | 7.9 | 7.73 | 7.68 | 2.78% | 0.65% | 3.7×2.1 | 3.71×2.08 | 0.9836 | área 2.78% diferente do carimbo (7.9 m²) |
| ATENÇÃO | S-044 | Reunião | 7.65 | 7.41 | 7.37 | 3.66% | 0.54% | 3.55×2.1 | 3.56×2.08 | 0.9835 | área 3.66% diferente do carimbo (7.65 m²) |
| ATENÇÃO | S-045 | Reunião | 7.65 | 7.41 | 7.37 | 3.66% | 0.54% | 3.55×2.1 | 3.56×2.08 | 0.9835 | área 3.66% diferente do carimbo (7.65 m²) |
| ATENÇÃO | S-046 | Reunião | 7.65 | 7.41 | 7.37 | 3.66% | 0.54% | 3.55×2.1 | 3.56×2.08 | 0.9835 | área 3.66% diferente do carimbo (7.65 m²) |
| ATENÇÃO | S-047 | Reunião | 7.65 | 7.41 | 7.37 | 3.66% | 0.54% | 3.55×2.1 | 3.56×2.08 | 0.9835 | área 3.66% diferente do carimbo (7.65 m²) |
| ATENÇÃO | S-048 | Reunião | 7.65 | 7.41 | 7.37 | 3.66% | 0.54% | 3.55×2.1 | 3.56×2.08 | 0.9835 | área 3.66% diferente do carimbo (7.65 m²) |
| ATENÇÃO | S-049 | Reunião | 7.65 | 7.41 | 7.37 | 3.66% | 0.54% | 3.55×2.1 | 3.56×2.08 | 0.9835 | área 3.66% diferente do carimbo (7.65 m²) |
| ATENÇÃO | S-050 | Reunião | 7.65 | 7.41 | 7.37 | 3.66% | 0.54% | 3.55×2.1 | 3.56×2.08 | 0.9835 | área 3.66% diferente do carimbo (7.65 m²) |
| ATENÇÃO | S-052 | Reunião | 7.9 | 7.73 | 7.68 | 2.78% | 0.65% | 3.7×2.1 | 3.71×2.08 | 0.9836 | área 2.78% diferente do carimbo (7.9 m²) |
| ATENÇÃO | S-053 | Reunião | 7.65 | 7.41 | 7.37 | 3.66% | 0.54% | 3.55×2.1 | 3.56×2.08 | 0.9835 | área 3.66% diferente do carimbo (7.65 m²) |
| ATENÇÃO | S-054 | Reunião | 7.65 | 7.41 | 7.37 | 3.66% | 0.54% | 3.55×2.1 | 3.56×2.08 | 0.9835 | área 3.66% diferente do carimbo (7.65 m²) |
| ATENÇÃO | S-055 | Reunião | 7.65 | 7.41 | 7.37 | 3.66% | 0.54% | 3.55×2.1 | 3.56×2.08 | 0.9835 | área 3.66% diferente do carimbo (7.65 m²) |
| ATENÇÃO | S-083 | Circulação | 774.6 | 751.25 | 745.34 | 3.78% | 0.79% | 71.27×21.72 | 71.25×21.73 | 0.9864 | área 3.78% diferente do carimbo (774.6 m²) |
| ATENÇÃO | S-086 | Reunião | 7.35 | 7.1 | 7.12 | 3.13% | 0.28% | 3.55×2.1 | 3.56×2.11 | 0.989 | área 3.13% diferente do carimbo (7.35 m²) |
| ATENÇÃO | S-087 | Reunião | 7.65 | 7.41 | 7.37 | 3.66% | 0.54% | 3.55×2.1 | 3.56×2.08 | 0.9835 | área 3.66% diferente do carimbo (7.65 m²) |
| ATENÇÃO | T-026 | Jardim Pátio | — | 84.66 | 85.01 | — | 0.41% | 14.67×12.47 | 14.68×12.24 | 0.9675 | IoU 0.9675 com a planta; forma desenhada à mão na configuração |
| ATENÇÃO | T-027 | Área Técnica | — | 23.49 | 23.49 | — | 0.0% | 7.8×3.1 | 7.81×3.01 | 0.9923 | dimensão 2.9% diferente da planta; forma desenhada à mão na configuração |
| ATENÇÃO | T-031 | Lab. de Termociência e Energia - Módulo 2 | 52.45 | 53.09 | 53.16 | 1.35% | 0.13% | 7.77×7.3 | 7.78×7.28 | 0.9925 | espaço sem parede dividido entre dois carimbos (corte reto) |
| ATENÇÃO | T-040 | Lab. de Termociência e Energia - Módulo 1 | 52.9 | 53.44 | 53.48 | 1.1% | 0.07% | 7.35×7.3 | 7.36×7.28 | 0.9944 | espaço sem parede dividido entre dois carimbos (corte reto) |
| ATENÇÃO | T-042 | Pátio | 53.05 | 51.34 | 51.46 | 3.0% | 0.23% | 15.12×6.27 | 15.13×6.28 | 0.9948 | área 3.0% diferente do carimbo (53.05 m²) |
| ATENÇÃO | T-061 | Área Técnica | — | 8.79 | 8.79 | — | 0.0% | 3.1×2.9 | 3.03×2.91 | 0.9839 | dimensão 2.26% diferente da planta; forma desenhada à mão na configuração |
| APROVADO | S-001 | Sala de Profs | — | 16.02 | 15.98 | — | 0.25% | 4.28×3.75 | 4.27×3.76 | 0.994 |  |
| APROVADO | S-002 | Sala de Profs | — | 15.39 | 15.34 | — | 0.32% | 4.28×3.6 | 4.27×3.61 | 0.9939 |  |
| APROVADO | S-003 | Sala de Profs | — | 15.39 | 15.34 | — | 0.32% | 4.28×3.6 | 4.27×3.61 | 0.9939 |  |
| APROVADO | S-004 | Sala de Profs | — | 15.39 | 15.35 | — | 0.26% | 4.28×3.6 | 4.27×3.61 | 0.9939 |  |
| APROVADO | S-005 | Sala de Profs | — | 15.39 | 15.35 | — | 0.26% | 4.28×3.6 | 4.27×3.61 | 0.9939 |  |
| APROVADO | S-006 | Sala de Profs | — | 15.39 | 15.35 | — | 0.26% | 4.28×3.6 | 4.27×3.61 | 0.9939 |  |
| APROVADO | S-007 | Sala de Profs | — | 15.39 | 15.35 | — | 0.26% | 4.28×3.6 | 4.27×3.61 | 0.9939 |  |
| APROVADO | S-008 | Sala de Profs | — | 15.39 | 15.35 | — | 0.26% | 4.28×3.6 | 4.27×3.61 | 0.9939 |  |
| APROVADO | S-009 | Sala de Profs | — | 15.39 | 15.35 | — | 0.26% | 4.28×3.6 | 4.27×3.61 | 0.9939 |  |
| APROVADO | S-010 | Sala de Profs | — | 15.39 | 15.35 | — | 0.26% | 4.28×3.6 | 4.27×3.61 | 0.9939 |  |
| APROVADO | S-011 | Sala de Profs | — | 15.39 | 15.35 | — | 0.26% | 4.28×3.6 | 4.27×3.61 | 0.9939 |  |
| APROVADO | S-012 | Sala de Profs | — | 16.02 | 15.98 | — | 0.25% | 4.28×3.75 | 4.27×3.76 | 0.994 |  |
| APROVADO | S-013 | Sala de Profs | — | 16.02 | 15.98 | — | 0.25% | 4.28×3.75 | 4.27×3.76 | 0.994 |  |
| APROVADO | S-014 | Sala de Profs | — | 15.39 | 15.35 | — | 0.26% | 4.28×3.6 | 4.27×3.61 | 0.9939 |  |
| APROVADO | S-015 | Sala de Profs | — | 15.39 | 15.35 | — | 0.26% | 4.28×3.6 | 4.27×3.61 | 0.9939 |  |
| APROVADO | S-016 | Sala de Profs | — | 15.39 | 15.35 | — | 0.26% | 4.28×3.6 | 4.27×3.61 | 0.9939 |  |
| APROVADO | S-017 | Sala de Profs | — | 15.28 | 15.24 | — | 0.26% | 4.28×3.58 | 4.27×3.58 | 0.9939 |  |
| APROVADO | S-018 | Sala de Profs | — | 15.81 | 15.77 | — | 0.25% | 4.28×3.7 | 4.27×3.71 | 0.9939 |  |
| APROVADO | S-019 | Reunião | 7.9 | 7.88 | 7.88 | 0.25% | 0.0% | 3.77×2.1 | 3.78×2.09 | 0.9911 |  |
| APROVADO | S-020 | Reunião | 7.65 | 7.57 | 7.57 | 1.05% | 0.0% | 3.62×2.1 | 3.63×2.09 | 0.9908 |  |
| APROVADO | S-021 | Reunião | 7.65 | 7.57 | 7.57 | 1.05% | 0.0% | 3.62×2.1 | 3.63×2.09 | 0.9908 |  |
| APROVADO | S-022 | Reunião | 7.65 | 7.57 | 7.57 | 1.05% | 0.0% | 3.62×2.1 | 3.63×2.09 | 0.9908 |  |
| APROVADO | S-023 | Reunião | 13.05 | 13.03 | 13.08 | 0.23% | 0.38% | 7.53×2.1 | 7.53×2.11 | 0.9913 |  |
| APROVADO | S-025 | Reunião | 7.65 | 7.57 | 7.57 | 1.05% | 0.0% | 3.62×2.1 | 3.63×2.09 | 0.9908 |  |
| APROVADO | S-026 | Reunião | 7.65 | 7.57 | 7.57 | 1.05% | 0.0% | 3.62×2.1 | 3.63×2.09 | 0.9908 |  |
| APROVADO | S-027 | Reunião | 15.75 | 15.65 | 15.7 | 0.32% | 0.32% | 7.47×2.1 | 7.48×2.11 | 0.9933 |  |
| APROVADO | S-028 | Rampa | — | 115.38 | 114.72 | — | 0.57% | 21.07×5.47 | 21.06×5.46 | 0.9951 | forma desenhada à mão na configuração |
| APROVADO | S-029 | Escada Leste Norte | — | 13.32 | 13.32 | — | 0.0% | 4.8×2.77 | 4.81×2.78 | 0.9965 | forma desenhada à mão na configuração |
| APROVADO | S-034 | Área aberta 1 | — | 53.02 | 53.03 | — | 0.02% | 15.15×3.5 | 15.16×3.51 | 0.9978 |  |
| APROVADO | S-035 | Sanitário 4 - Masculino | 26.95 | 27.12 | 27.14 | 0.71% | 0.07% | 8.28×3.55 | 8.28×3.56 | 0.9962 |  |
| APROVADO | S-036 | Escada Central | — | 19.98 | 20.02 | — | 0.2% | 5.78×4.17 | 5.78×4.17 | 0.9894 | forma desenhada à mão na configuração |
| APROVADO | S-038 | Sanitário 3 - Feminino | 26.95 | 27.12 | 27.14 | 0.71% | 0.07% | 8.28×3.55 | 8.28×3.56 | 0.996 |  |
| APROVADO | S-042 | Escada Leste Sul | — | 13.68 | 13.8 | — | 0.88% | 4.8×2.9 | 4.81×2.88 | 0.9879 | forma desenhada à mão na configuração |
| APROVADO | S-056 | Reunião | 15.75 | 15.65 | 15.7 | 0.32% | 0.32% | 7.47×2.1 | 7.48×2.11 | 0.9933 |  |
| APROVADO | S-057 | Sala de Profs | — | 16.11 | 16.03 | — | 0.5% | 4.3×3.75 | 4.28×3.76 | 0.9938 |  |
| APROVADO | S-058 | Sala de Profs | — | 15.47 | 15.39 | — | 0.52% | 4.3×3.6 | 4.28×3.61 | 0.9938 |  |
| APROVADO | S-059 | Sala de Profs | — | 15.47 | 15.39 | — | 0.52% | 4.3×3.6 | 4.28×3.61 | 0.9938 |  |
| APROVADO | S-060 | Sala de Profs | — | 15.47 | 15.39 | — | 0.52% | 4.3×3.6 | 4.28×3.61 | 0.9938 |  |
| APROVADO | S-061 | Sala de Profs | 15.7 | 15.67 | 15.59 | 0.7% | 0.51% | 4.32×3.62 | 4.31×3.63 | 0.9938 |  |
| APROVADO | S-062 | Sala de Profs | 15.7 | 15.67 | 15.59 | 0.7% | 0.51% | 4.32×3.62 | 4.31×3.63 | 0.9938 |  |
| APROVADO | S-063 | Sala de Profs | 15.7 | 15.67 | 15.59 | 0.7% | 0.51% | 4.32×3.62 | 4.31×3.63 | 0.9938 |  |
| APROVADO | S-064 | Sala de Profs | — | 15.47 | 15.39 | — | 0.52% | 4.3×3.6 | 4.28×3.61 | 0.9938 |  |
| APROVADO | S-065 | Sala de Profs | 15.7 | 15.67 | 15.59 | 0.7% | 0.51% | 4.32×3.62 | 4.31×3.63 | 0.9938 |  |
| APROVADO | S-066 | Sala de Profs | 15.7 | 15.67 | 15.59 | 0.7% | 0.51% | 4.32×3.62 | 4.31×3.63 | 0.9938 |  |
| APROVADO | S-067 | Sala de Profs | 15.7 | 15.67 | 15.59 | 0.7% | 0.51% | 4.32×3.62 | 4.31×3.63 | 0.9938 |  |
| APROVADO | S-068 | Sala de Profs | — | 16.11 | 16.03 | — | 0.5% | 4.3×3.75 | 4.28×3.76 | 0.9938 |  |
| APROVADO | S-069 | Sala de Profs | 16.25 | 16.31 | 16.23 | 0.12% | 0.49% | 4.32×3.77 | 4.31×3.78 | 0.9938 |  |
| APROVADO | S-070 | Sala de Profs | — | 15.47 | 15.39 | — | 0.52% | 4.3×3.6 | 4.28×3.61 | 0.9938 |  |
| APROVADO | S-071 | Sala de Profs | 15.7 | 15.67 | 15.59 | 0.7% | 0.51% | 4.32×3.62 | 4.31×3.63 | 0.9938 |  |
| APROVADO | S-072 | Sala de Profs | — | 15.47 | 15.39 | — | 0.52% | 4.3×3.6 | 4.28×3.61 | 0.9938 |  |
| APROVADO | S-073 | Sala de Profs | 15.7 | 15.56 | 15.48 | 1.4% | 0.51% | 4.32×3.6 | 4.31×3.61 | 0.9938 |  |
| APROVADO | S-074 | Reunião | 7.65 | 7.57 | 7.57 | 1.05% | 0.0% | 3.62×2.1 | 3.63×2.09 | 0.9908 |  |
| APROVADO | S-075 | Reunião | 7.65 | 7.57 | 7.57 | 1.05% | 0.0% | 3.62×2.1 | 3.63×2.09 | 0.9908 |  |
| APROVADO | S-076 | Reunião | 7.35 | 7.26 | 7.3 | 0.68% | 0.55% | 3.62×2.1 | 3.63×2.11 | 0.9892 |  |
| APROVADO | S-077 | Reunião | 7.65 | 7.57 | 7.57 | 1.05% | 0.0% | 3.62×2.1 | 3.63×2.09 | 0.9908 |  |
| APROVADO | S-078 | Reunião | 7.65 | 7.57 | 7.57 | 1.05% | 0.0% | 3.62×2.1 | 3.63×2.09 | 0.9908 |  |
| APROVADO | S-079 | Reunião | 7.65 | 7.57 | 7.57 | 1.05% | 0.0% | 3.62×2.1 | 3.63×2.09 | 0.9908 |  |
| APROVADO | S-080 | Reunião | 7.9 | 7.88 | 7.88 | 0.25% | 0.0% | 3.77×2.1 | 3.78×2.09 | 0.9911 |  |
| APROVADO | S-081 | Reunião | 7.65 | 7.57 | 7.57 | 1.05% | 0.0% | 3.62×2.1 | 3.63×2.09 | 0.9908 |  |
| APROVADO | S-082 | Lab. de Termociência e Energia - Módulo 2 | 52.55 | 51.59 | 51.6 | 1.81% | 0.02% | 7.62×7.25 | 7.62×7.22 | 0.991 |  |
| APROVADO | S-084 | Sala sem nome 2 | — | 7.51 | 7.51 | — | 0.0% | 2.97×2.52 | 2.98×2.53 | 0.9954 |  |
| APROVADO | S-085 | Sala sem nome 3 | — | 7.51 | 7.51 | — | 0.0% | 2.97×2.52 | 2.98×2.53 | 0.9954 |  |
| APROVADO | S-088 | Sala de Profs | — | 15.9 | 15.82 | — | 0.5% | 4.3×3.7 | 4.28×3.71 | 0.9938 |  |
| APROVADO | T-001 | Acesso Área Técnica | — | 24.22 | 23.88 | — | 1.4% | 7.08×3.42 | 7.08×3.38 | 0.9867 | forma desenhada à mão na configuração |
| APROVADO | T-002 | Sanitário 5 - Feminino | 15.15 | 15.3 | 15.3 | 0.99% | 0.0% | 4.87×3.15 | 4.88×3.14 | 0.9899 |  |
| APROVADO | T-003 | Jardim | — | 52.62 | 52.53 | — | 0.17% | 7.5×7.12 | 7.49×7.05 | 0.9923 | forma desenhada à mão na configuração |
| APROVADO | T-004 | Lab. de Hardware | — | 55.33 | 55.24 | — | 0.16% | 8.78×6.55 | 8.77×6.53 | 0.9942 |  |
| APROVADO | T-005 | Sala de Apoio | — | 15.54 | 15.44 | — | 0.64% | 6.55×2.38 | 6.54×2.37 | 0.9893 |  |
| APROVADO | T-006 | Lab. de Hardware 2 | — | 54.37 | 54.35 | — | 0.04% | 8.62×6.55 | 8.62×6.54 | 0.9946 |  |
| APROVADO | T-007 | Lab. de Software e Simulação | — | 111.3 | 110.94 | — | 0.32% | 17.38×6.55 | 17.38×6.52 | 0.9936 |  |
| APROVADO | T-008 | Sala Técnica 1 | 23.4 | 23.63 | 23.61 | 0.9% | 0.08% | 6.55×3.62 | 6.52×3.63 | 0.9907 |  |
| APROVADO | T-010 | Apoio Técnico | 16.4 | 16.46 | 16.41 | 0.06% | 0.3% | 6.55×2.52 | 6.51×2.53 | 0.9905 |  |
| APROVADO | T-011 | Apoio Técnico 3 | 15.6 | 15.48 | 15.47 | 0.83% | 0.06% | 6.55×2.38 | 6.52×2.38 | 0.9917 |  |
| APROVADO | T-012 | Almoxarifado | 15.6 | 15.48 | 15.44 | 1.03% | 0.26% | 6.55×2.38 | 6.51×2.38 | 0.99 |  |
| APROVADO | T-013 | Depósito | — | 15.04 | 14.98 | — | 0.4% | 4.7×3.2 | 4.71×3.19 | 0.9928 | forma desenhada à mão na configuração |
| APROVADO | T-014 | Limpeza | 16.25 | 16.2 | 16.25 | 0.0% | 0.31% | 6.55×2.5 | 6.51×2.51 | 0.9857 |  |
| APROVADO | T-015 | Jardim Rampa | — | 23.22 | 23.23 | — | 0.04% | 21.3×1.1 | 21.3×1.1 | 0.9927 | forma desenhada à mão na configuração |
| APROVADO | T-016 | Rack | — | 4.96 | 5.0 | — | 0.81% | 3.77×1.32 | 3.78×1.33 | 0.9847 |  |
| APROVADO | T-017 | Hall de Acesso Norte | — | 26.29 | 26.29 | — | 0.0% | 7.08×3.73 | 7.06×3.73 | 0.9942 | forma desenhada à mão na configuração |
| APROVADO | T-019 | Reparos | — | 14.92 | 14.77 | — | 1.01% | 4.7×3.22 | 4.71×3.21 | 0.9861 | forma desenhada à mão na configuração |
| APROVADO | T-021 | Sanitário 6 - Masculino | 15.15 | 15.31 | 15.36 | 1.39% | 0.33% | 4.87×3.15 | 4.88×3.16 | 0.9938 |  |
| APROVADO | T-022 | Jardim Rampa | — | 37.52 | 37.88 | — | 0.96% | 17.82×2.12 | 17.83×2.13 | 0.9872 | forma desenhada à mão na configuração |
| APROVADO | T-023 | Escada Leste Norte | — | 13.32 | 13.32 | — | 0.0% | 4.8×2.77 | 4.81×2.78 | 0.9965 | forma desenhada à mão na configuração |
| APROVADO | T-025 | Jardim Pátio | — | 66.48 | 66.55 | — | 0.11% | 14.57×6.28 | 14.58×6.28 | 0.9964 | forma desenhada à mão na configuração |
| APROVADO | T-028 | Cantina | — | 13.28 | 13.28 | — | 0.0% | 4.72×2.83 | 4.73×2.81 | 0.9902 | forma desenhada à mão na configuração |
| APROVADO | T-029 | Jardim Pátio | — | 62.0 | 62.03 | — | 0.05% | 9.22×8.53 | 9.24×8.53 | 0.9979 | forma desenhada à mão na configuração |
| APROVADO | T-030 | Jardim Pátio | — | 33.15 | 33.16 | — | 0.03% | 8.78×3.8 | 8.78×3.81 | 0.9973 |  |
| APROVADO | T-032 | Sanitário 2 - Masculino | 26.95 | 27.12 | 27.14 | 0.71% | 0.07% | 8.28×3.55 | 8.28×3.56 | 0.9962 |  |
| APROVADO | T-034 | Pátio | — | 95.24 | 95.37 | — | 0.14% | 14.57×12.97 | 14.58×12.98 | 0.9957 | forma desenhada à mão na configuração |
| APROVADO | T-035 | Escada Central | — | 19.96 | 20.01 | — | 0.25% | 5.78×4.17 | 5.78×4.18 | 0.9937 | forma desenhada à mão na configuração |
| APROVADO | T-036 | Elevador | — | 2.4 | 2.36 | — | 1.67% | 1.62×1.5 | 1.58×1.51 | 0.9808 | forma desenhada à mão na configuração |
| APROVADO | T-038 | Sanitário 1 - Feminino | 26.95 | 27.33 | 27.35 | 1.48% | 0.07% | 8.28×3.58 | 8.28×3.58 | 0.996 |  |
| APROVADO | T-039 | Lab. de Mockup | — | 124.1 | 124.02 | — | 0.06% | 11.57×10.85 | 11.56×10.83 | 0.998 | forma desenhada à mão na configuração |
| APROVADO | T-041 | Jardim Pátio | — | 32.52 | 32.52 | — | 0.0% | 9.22×3.52 | 9.23×3.53 | 0.9976 | forma desenhada à mão na configuração |
| APROVADO | T-044 | Escada Leste Sul | — | 13.68 | 13.68 | — | 0.0% | 4.8×2.85 | 4.81×2.86 | 0.9965 | forma desenhada à mão na configuração |
| APROVADO | T-045 | Lab. de Física e Caracterização Eletromagnética de Materiais | 55.1 | 55.63 | 55.53 | 0.78% | 0.18% | 8.78×6.58 | 8.78×6.56 | 0.9946 |  |
| APROVADO | T-046 | Sala sem nome 2 | — | 15.39 | 15.39 | — | 0.0% | 6.55×2.35 | 6.56×2.36 | 0.9964 |  |
| APROVADO | T-047 | Lab. de Física e Caracterização Eletromagnética de Materiais 2 | 54.1 | 54.66 | 54.76 | 1.22% | 0.18% | 8.62×6.58 | 8.63×6.58 | 0.9963 |  |
| APROVADO | T-048 | Lab. de Eletricidade e Energia | 94.2 | 95.35 | 95.48 | 1.36% | 0.14% | 14.88×6.58 | 14.88×6.58 | 0.9972 |  |
| APROVADO | T-049 | Lab. de Materiais | 54.75 | 55.32 | 55.25 | 0.91% | 0.13% | 10.02×6.57 | 10.03×6.56 | 0.9929 |  |
| APROVADO | T-050 | Sala de Apoio | — | 6.72 | 6.69 | — | 0.45% | 3.17×2.12 | 3.16×2.13 | 0.9935 | forma desenhada à mão na configuração |
| APROVADO | T-051 | Estar/Copa Funcionários | 48.6 | 49.36 | 49.1 | 1.03% | 0.53% | 7.53×6.58 | 7.53×6.53 | 0.9909 |  |
| APROVADO | T-052 | Jardim Sul | — | 52.61 | 52.54 | — | 0.13% | 7.5×7.17 | 7.49×7.18 | 0.9965 | forma desenhada à mão na configuração |
| APROVADO | T-054 | Hall de Acesso Sul | — | 50.51 | 50.51 | — | 0.0% | 7.15×7.08 | 7.16×7.08 | 0.9977 | forma desenhada à mão na configuração |
| APROVADO | T-055 | Lab. de Química Geral e Energia | 58.2 | 58.94 | 59.04 | 1.44% | 0.17% | 9.35×6.58 | 9.29×6.58 | 0.992 |  |
| APROVADO | T-057 | Área aberta 1 | — | 48.13 | 48.13 | — | 0.0% | 6.97×6.9 | 6.98×6.91 | 0.9982 |  |
| APROVADO | T-058 | Apoio Técnico 2 | 15.6 | 15.5 | 15.5 | 0.64% | 0.0% | 6.55×2.38 | 6.53×2.38 | 0.9923 |  |
| APROVADO | T-059 | Jardim Rampa | — | 19.7 | 19.73 | — | 0.15% | 21.3×0.95 | 21.31×0.95 | 0.9966 | forma desenhada à mão na configuração |
| APROVADO | T-060 | Jardim Pátio | — | 16.54 | 16.54 | — | 0.0% | 15.12×1.1 | 15.13×1.09 | 0.9888 |  |
| APROVADO | T-062 | Circulação | 685.35 | 685.0 | 681.11 | 0.62% | 0.57% | 74.94×28.23 | 75.16×22.88 | 0.9842 |  |
| APROVADO | T-063 | Jardim Pátio | — | 8.75 | 8.71 | — | 0.46% | 3.7×3.15 | 3.71×3.16 | 0.992 |  |
| APROVADO | T-064 | Rampa | — | 78.56 | 77.92 | — | 0.81% | 21.2×5.52 | 21.06×5.53 | 0.9882 | forma desenhada à mão na configuração |
| APROVADO | T-065 | Apoio | 6.45 | 6.48 | 6.48 | 0.47% | 0.0% | 3.5×1.85 | 3.51×1.86 | 0.9949 |  |
| APROVADO | T-066 | Sala sem nome 3 | — | 6.48 | 6.46 | — | 0.31% | 3.17×2.05 | 3.16×2.06 | 0.9933 | forma desenhada à mão na configuração |
| APROVADO | T-067 | Sala sem nome 4 | — | 15.04 | 14.99 | — | 0.33% | 6.5×2.35 | 6.48×2.36 | 0.9939 |  |
