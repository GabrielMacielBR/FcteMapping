# Auditoria geométrica — mapa 3D da UED

Gerado por `scripts/planta_para_geojson.py` a partir de `assets/UED.pdf`. Referência de cada ambiente: o espaço livre entre as faces das paredes nas camadas do CAD (AR-ALV/DIV/EST-CRT), rasterizado a 5 cm. Também se compara com a área escrita no carimbo da sala.

Tolerâncias: área 2.0%, dimensões 1.0% (ou até 5 cm), IoU ≥ 0.98.

## Resumo

- Ambientes no mapa: **100**
- APROVADO: **49** · ATENÇÃO: **31** · ERRO: **20**
- Com área no carimbo: 65; dentro de 2.0% do carimbo: 25
- IoU com a planta: mínimo 0.723, mediana 0.990

## Escala, estrutura e portas por pavimento

### Térreo

- Escala: 0.036372 m por ponto do PDF, a mesma em X e Y (sem distorção por construção).
- Conferência pela área dos carimbos (24 salas): área medida / carimbo = 0.9902 (mediana) → erro linear de escala 0.49% (APROVADO, tolerância 0,5%).
- Pilares: 73; eixos da malha X 11, Y 9; vãos entre eixos X [1.59, 1.61, 4.26, 5.81, 8.56, 8.59, 9.93, 9.97, 10.05, 10.08] m, Y [3.2, 6.96, 7.3, 7.49, 7.52, 7.55, 7.58, 7.67] m.
- Portas (vão com batente nas duas pontas): 8, largura de 0.88 a 1.62 m. Sem ligar dois espaços: 2 em [[7.1, 39.6], [4.1, 48.4]].
- Área dos ambientes: 3478.8 m²; circulação: 421.7 m².

### Superior

- Escala: 0.036372 m por ponto do PDF, a mesma em X e Y (sem distorção por construção).
- Conferência pela área dos carimbos (20 salas): área medida / carimbo = 0.9971 (mediana) → erro linear de escala 0.15% (APROVADO, tolerância 0,5%).
- Pilares: 72; eixos da malha X 12, Y 9; vãos entre eixos X [1.56, 2.69, 3.12, 4.26, 8.58, 8.62, 9.96, 9.97, 10.05] m, Y [3.2, 6.96, 7.3, 7.5, 7.52, 7.55, 7.58, 7.67] m.
- Portas (vão com batente nas duas pontas): 15, largura de 0.75 a 2.4 m. Sem ligar dois espaços: 2 em [[4.1, 48.4], [23.9, 54.8]].
- Área dos ambientes: 2416.3 m²; circulação: 497.5 m².

## Por ambiente

Áreas em m², dimensões em m (comprimento × largura do retângulo mínimo). "Planta" = espaço entre as paredes no CAD.

| Resultado | Código | Ambiente | Carimbo | Planta | Mapa | Δ carimbo | Δ planta | Planta C×L | Mapa C×L | IoU | Observações |
|---|---|---|---:|---:|---:|---:|---:|---|---|---:|---|
| ERRO | S-019 | Rack | 3.7 | 2.92 | 3.05 | 17.57% | 4.45% | 2.97×1.02 | 2.98×1.03 | 0.9504 | área do mapa 4.45% fora da geometria da planta; IoU 0.9504 com a planta; área 17.57% diferente do carimbo (3.7 m²) |
| ERRO | S-026 | Circulação | 5.18 | 4.26 | 4.26 | 17.76% | 0.0% | 6.55×0.65 | 6.56×0.66 | 0.9895 | área 17.76% diferente do carimbo (5.18 m²); espaço sem parede dividido entre dois carimbos (corte reto) |
| ERRO | S-028 | Sala Multiuso 3 | 24.24 | 19.32 | 19.32 | 20.3% | 0.0% | 6.55×2.95 | 6.56×2.96 | 0.9969 | área 20.3% diferente do carimbo (24.24 m²); espaço sem parede dividido entre dois carimbos (corte reto) |
| ERRO | S-032 | Cabine de Tradução | 6.46 | 7.79 | 7.84 | 21.36% | 0.64% | 3.55×2.3 | 3.56×2.29 | 0.9885 | área 21.36% diferente do carimbo (6.46 m²) |
| ERRO | S-036 | Cabine de Projeção | 6.46 | 7.62 | 7.67 | 18.73% | 0.66% | 3.47×2.3 | 3.48×2.29 | 0.989 | área 18.73% diferente do carimbo (6.46 m²) |
| ERRO | S-038 | Hall Atendimento | 46.47 | 49.31 | 35.91 | 22.72% | 27.18% | 40.7×4.85 | 7.53×4.86 | 0.7233 | área do mapa 27.18% fora da geometria da planta; IoU 0.7233 com a planta; área 22.72% diferente do carimbo (46.47 m²); espaço sem parede dividido entre dois carimbos (corte reto) |
| ERRO | T-011 | Jardim | 52.52 | 22.81 | 22.83 | 56.53% | 0.09% | 10.27×5.35 | 10.28×5.36 | 0.9813 | área 56.53% diferente do carimbo (52.52 m²) |
| ERRO | T-012 | Circulação | 205.73 | 144.89 | 146.53 | 28.78% | 1.13% | 29.7×10.18 | 29.69×10.18 | 0.9866 | área 28.78% diferente do carimbo (205.73 m²) |
| ERRO | T-013 | Plataforma Elevatória | — | 1.3 | 1.0 | — | 23.08% | 1.77×1.68 | 1.61×0.63 | 0.764 | área do mapa 23.08% fora da geometria da planta; dimensão 62.5% diferente da planta; IoU 0.764 com a planta; forma desenhada à mão na configuração |
| ERRO | T-026 | Pátio Descoberto | 510.1 | 449.89 | 450.76 | 11.63% | 0.19% | 50.37×21.37 | 50.38×21.38 | 0.9962 | área 11.63% diferente do carimbo (510.1 m²) |
| ERRO | T-027 | Circulação | 42.73 | 20.8 | 21.01 | 50.83% | 1.01% | 7.45×3.12 | 7.46×3.13 | 0.9852 | área 50.83% diferente do carimbo (42.73 m²) |
| ERRO | T-030 | Jardim | 250.88 | 294.24 | 296.2 | 18.06% | 0.67% | 29.8×14.38 | 29.81×14.38 | 0.9842 | área 18.06% diferente do carimbo (250.88 m²) |
| ERRO | T-031 | Teatro de Arena | 99.65 | 52.52 | 52.38 | 47.44% | 0.27% | 9.95×6.2 | 9.96×6.17 | 0.9952 | área 47.44% diferente do carimbo (99.65 m²) |
| ERRO | T-035 | Circulação | 63.4 | 39.29 | 39.55 | 37.62% | 0.66% | 14.5×2.8 | 14.51×2.81 | 0.9906 | área 37.62% diferente do carimbo (63.4 m²); espaço sem parede dividido entre dois carimbos (corte reto) |
| ERRO | T-038 | Depósito de Material de Limpeza | 11.35 | 9.96 | 10.05 | 11.45% | 0.9% | 8.87×1.52 | 8.86×1.51 | 0.9706 | IoU 0.9706 com a planta; área 11.45% diferente do carimbo (11.35 m²); espaço sem parede dividido entre dois carimbos (corte reto) |
| ERRO | T-042 | Jardim | 183.62 | 158.39 | 158.19 | 13.85% | 0.13% | 14.7×14.55 | 14.71×14.56 | 0.9971 | área 13.85% diferente do carimbo (183.62 m²); espaço sem parede dividido entre dois carimbos (corte reto) |
| ERRO | T-045 | Hall | 137.1 | 116.71 | 117.05 | 14.62% | 0.29% | 18.96×8.26 | 18.06×8.59 | 0.972 | IoU 0.972 com a planta; área 14.62% diferente do carimbo (137.1 m²) |
| ERRO | T-046 | Jardim | 183.9 | 156.02 | 156.4 | 14.95% | 0.24% | 20.55×9.53 | 19.96×8.98 | 0.9781 | IoU 0.9781 com a planta; área 14.95% diferente do carimbo (183.9 m²) |
| ERRO | T-055 | Área aberta 10 | — | 16.16 | 16.02 | — | 0.87% | 8.7×2.38 | 8.67×1.86 | 0.8449 | IoU 0.8449 com a planta |
| ERRO | T-056 | Subestação / Quadros | 26.85 | 32.14 | 31.98 | 19.11% | 0.5% | 9.6×3.83 | 9.61×3.83 | 0.9901 | área 19.11% diferente do carimbo (26.85 m²) |
| ATENÇÃO | S-010 | Circulação | 229.49 | 242.93 | 240.65 | 4.86% | 0.94% | 65.91×33.83 | 65.92×33.81 | 0.9836 | área 4.86% diferente do carimbo (229.49 m²); espaço sem parede dividido entre dois carimbos (corte reto) |
| ATENÇÃO | S-011 | Circulação | 40.12 | 42.43 | 42.09 | 4.91% | 0.8% | 17.12×3.25 | 17.13×3.21 | 0.9837 | área 4.91% diferente do carimbo (40.12 m²); espaço sem parede dividido entre dois carimbos (corte reto) |
| ATENÇÃO | S-016 | Sanitário Masculino | 20.09 | 19.9 | 20.38 | 1.44% | 2.41% | 6.67×3.4 | 6.68×3.41 | 0.9735 | área do mapa 2.41% fora da geometria da planta; IoU 0.9735 com a planta |
| ATENÇÃO | S-017 | Sanitário Masculino | 20.09 | 19.46 | 19.56 | 2.64% | 0.51% | 6.67×3.4 | 6.68×3.41 | 0.9836 | área 2.64% diferente do carimbo (20.09 m²) |
| ATENÇÃO | S-018 | Sanitário Feminino | 20.09 | 19.01 | 19.6 | 2.44% | 3.1% | 6.67×3.4 | 6.68×3.41 | 0.959 | área do mapa 3.1% fora da geometria da planta; IoU 0.959 com a planta; área 2.44% diferente do carimbo (20.09 m²) |
| ATENÇÃO | S-020 | Sanitário Feminino | 20.09 | 18.78 | 19.13 | 4.78% | 1.86% | 6.67×3.4 | 6.68×3.41 | 0.962 | IoU 0.962 com a planta; área 4.78% diferente do carimbo (20.09 m²) |
| ATENÇÃO | S-023 | Área aberta 3 | — | 7.64 | 7.69 | — | 0.65% | 6.83×1.85 | 6.77×1.86 | 0.9725 | IoU 0.9725 com a planta |
| ATENÇÃO | S-024 | Rack | 3.7 | 3.9 | 3.95 | 6.76% | 1.28% | 2.75×1.45 | 2.73×1.46 | 0.9756 | IoU 0.9756 com a planta; área 6.76% diferente do carimbo (3.7 m²); espaço sem parede dividido entre dois carimbos (corte reto) |
| ATENÇÃO | S-025 | Apoio | 17.16 | 17.36 | 17.63 | 2.74% | 1.56% | 9.4×1.92 | 9.38×1.93 | 0.9801 | área 2.74% diferente do carimbo (17.16 m²); espaço sem parede dividido entre dois carimbos (corte reto) |
| ATENÇÃO | S-027 | Depósito | 13.55 | 13.92 | 13.97 | 3.1% | 0.36% | 5.97×2.4 | 5.98×2.41 | 0.992 | área 3.1% diferente do carimbo (13.55 m²) |
| ATENÇÃO | S-029 | Sala de Informática | 194.8 | 194.57 | 195.92 | 0.57% | 0.69% | 20.9×9.4 | 20.91×9.37 | 0.9927 | espaço sem parede dividido entre dois carimbos (corte reto) |
| ATENÇÃO | S-039 | Circulação | 78.97 | 84.06 | 83.92 | 6.27% | 0.17% | 41.55×3.55 | 41.53×3.56 | 0.9881 | área 6.27% diferente do carimbo (78.97 m²); espaço sem parede dividido entre dois carimbos (corte reto) |
| ATENÇÃO | S-041 | Antecâmara | 11.57 | 10.93 | 10.84 | 6.31% | 0.82% | 4.82×2.3 | 4.83×2.26 | 0.9727 | IoU 0.9727 com a planta; área 6.31% diferente do carimbo (11.57 m²) |
| ATENÇÃO | T-001 | Sala de Aula (60 alunos) | 64.99 | 70.35 | 70.56 | 8.57% | 0.3% | 9.62×7.35 | 9.61×7.36 | 0.9953 | área 8.57% diferente do carimbo (64.99 m²) |
| ATENÇÃO | T-002 | Sala de Aula (60 alunos) | 64.99 | 70.35 | 70.56 | 8.57% | 0.3% | 9.62×7.35 | 9.61×7.36 | 0.9953 | área 8.57% diferente do carimbo (64.99 m²) |
| ATENÇÃO | T-015 | Jardim | 60.82 | 56.7 | 56.72 | 6.74% | 0.04% | 15.1×3.77 | 15.11×3.78 | 0.9976 | área 6.74% diferente do carimbo (60.82 m²) |
| ATENÇÃO | T-016 | Jardim | 58.75 | 56.7 | 56.72 | 3.46% | 0.04% | 15.1×3.77 | 15.11×3.78 | 0.9976 | área 3.46% diferente do carimbo (58.75 m²) |
| ATENÇÃO | T-018 | Área aberta 2 | — | 7.67 | 7.76 | — | 1.17% | 6.43×4.25 | 6.43×4.25 | 0.9757 | IoU 0.9757 com a planta |
| ATENÇÃO | T-021 | Área aberta 4 | — | 6.2 | 6.33 | — | 2.1% | 5.52×3.35 | 5.54×3.34 | 0.9677 | área do mapa 2.1% fora da geometria da planta; IoU 0.9677 com a planta |
| ATENÇÃO | T-023 | Sanitário Masculino | 20.09 | 19.58 | 19.66 | 2.14% | 0.41% | 6.65×3.38 | 6.66×3.38 | 0.9917 | área 2.14% diferente do carimbo (20.09 m²) |
| ATENÇÃO | T-024 | Rack | 3.7 | 3.62 | 3.69 | 0.27% | 1.93% | 2.95×1.25 | 2.96×1.26 | 0.9761 | IoU 0.9761 com a planta |
| ATENÇÃO | T-028 | Sanitário Masculino | 20.09 | 19.48 | 19.6 | 2.44% | 0.62% | 6.7×3.4 | 6.71×3.41 | 0.9835 | área 2.44% diferente do carimbo (20.09 m²) |
| ATENÇÃO | T-029 | Sanitário Feminino | 20.09 | 19.04 | 19.59 | 2.49% | 2.89% | 6.7×3.4 | 6.71×3.41 | 0.9561 | área do mapa 2.89% fora da geometria da planta; IoU 0.9561 com a planta; área 2.49% diferente do carimbo (20.09 m²) |
| ATENÇÃO | T-033 | Rack | 3.7 | 3.74 | 3.87 | 4.59% | 3.48% | 2.97×1.3 | 2.98×1.31 | 0.9604 | área do mapa 3.48% fora da geometria da planta; IoU 0.9604 com a planta; área 4.59% diferente do carimbo (3.7 m²) |
| ATENÇÃO | T-034 | Sanitário Feminino | 20.09 | 18.85 | 19.19 | 4.48% | 1.8% | 6.7×3.4 | 6.71×3.41 | 0.962 | IoU 0.962 com a planta; área 4.48% diferente do carimbo (20.09 m²) |
| ATENÇÃO | T-039 | Sala de Informática - Apoio | 17.17 | 17.38 | 17.65 | 2.8% | 1.55% | 9.4×1.92 | 9.38×1.93 | 0.9801 | área 2.8% diferente do carimbo (17.17 m²); espaço sem parede dividido entre dois carimbos (corte reto) |
| ATENÇÃO | T-043 | Sala de Informática (80 alunos) | 194.8 | 194.57 | 195.92 | 0.57% | 0.69% | 20.9×9.4 | 20.91×9.37 | 0.9927 | espaço sem parede dividido entre dois carimbos (corte reto) |
| ATENÇÃO | T-051 | Cantina | — | 19.96 | 19.89 | — | 0.35% | 5.67×3.62 | 5.53×3.61 | 0.9886 | dimensão 2.47% diferente da planta; forma desenhada à mão na configuração |
| ATENÇÃO | T-052 | Hall Recepção | 90.19 | 97.53 | 97.59 | 8.2% | 0.06% | 17.0×6.75 | 16.95×6.7 | 0.986 | área 8.2% diferente do carimbo (90.19 m²); espaço sem parede dividido entre dois carimbos (corte reto) |
| ATENÇÃO | T-054 | Rack | — | 6.83 | 6.81 | — | 0.29% | 3.67×1.9 | 3.59×1.91 | 0.9885 | dimensão 2.18% diferente da planta; forma desenhada à mão na configuração |
| ATENÇÃO | T-058 | Entrada | 108.11 | 97.61 | 97.5 | 9.81% | 0.11% | 10.62×10.0 | 10.64×10.01 | 0.9977 | área 9.81% diferente do carimbo (108.11 m²) |
| APROVADO | S-001 | Sala de Aula (60 alunos) | 64.99 | 64.82 | 64.87 | 0.18% | 0.08% | 9.57×6.77 | 9.58×6.78 | 0.9977 |  |
| APROVADO | S-002 | Sala de Aula (60 alunos) | 64.99 | 64.82 | 64.87 | 0.18% | 0.08% | 9.57×6.77 | 9.58×6.78 | 0.9977 |  |
| APROVADO | S-003 | Sala de Aula (120 alunos) | 129.24 | 130.7 | 130.8 | 1.21% | 0.08% | 13.62×9.68 | 13.62×9.68 | 0.9979 |  |
| APROVADO | S-004 | Sala de Aula (120 alunos) | 128.36 | 128.52 | 128.59 | 0.18% | 0.05% | 13.62×9.57 | 13.63×9.58 | 0.9983 |  |
| APROVADO | S-005 | Sala de Aula (120 alunos) | 128.36 | 128.52 | 128.59 | 0.18% | 0.05% | 13.62×9.57 | 13.63×9.58 | 0.9983 |  |
| APROVADO | S-006 | Sala de Aula (120 alunos) | 128.36 | 128.52 | 128.61 | 0.19% | 0.07% | 13.62×9.57 | 13.63×9.58 | 0.9981 |  |
| APROVADO | S-007 | Sala de Aula (120 alunos) | 129.24 | 130.7 | 130.8 | 1.21% | 0.08% | 13.62×9.68 | 13.62×9.68 | 0.9979 |  |
| APROVADO | S-008 | Sala de Aula (45 alunos) | 48.28 | 48.8 | 48.85 | 1.18% | 0.1% | 7.4×6.72 | 7.41×6.73 | 0.9972 |  |
| APROVADO | S-009 | Sala de Aula (45 alunos) | 48.28 | 48.97 | 49.01 | 1.51% | 0.08% | 7.42×6.72 | 7.43×6.73 | 0.9972 |  |
| APROVADO | S-012 | Plataforma Elevatória | — | 2.97 | 2.97 | — | 0.0% | 1.77×1.68 | 1.78×1.68 | 0.9907 | forma desenhada à mão na configuração |
| APROVADO | S-013 | Sala sem nome 1 | — | 20.64 | 20.7 | — | 0.29% | 5.33×3.9 | 5.33×3.89 | 0.9942 |  |
| APROVADO | S-014 | Escada | — | 30.76 | 30.69 | — | 0.23% | 5.9×5.4 | 5.91×5.41 | 0.9949 | forma desenhada à mão na configuração |
| APROVADO | S-015 | Escada | — | 34.24 | 34.17 | — | 0.2% | 6.2×5.7 | 6.21×5.71 | 0.9953 | forma desenhada à mão na configuração |
| APROVADO | S-021 | Sala sem nome 2 | — | 16.15 | 16.17 | — | 0.12% | 6.62×3.91 | 6.62×3.91 | 0.9859 |  |
| APROVADO | S-022 | Sala Multiuso 2 | 8.26 | 8.18 | 8.16 | 1.21% | 0.24% | 3.2×2.58 | 3.21×2.56 | 0.9943 |  |
| APROVADO | S-030 | SOU | 15.97 | 15.74 | 15.78 | 1.19% | 0.25% | 6.58×2.4 | 6.58×2.41 | 0.9937 |  |
| APROVADO | S-031 | Rampa | — | 153.94 | 153.32 | — | 0.4% | 15.23×11.68 | 15.19×11.44 | 0.9881 | forma desenhada à mão na configuração |
| APROVADO | S-033 | Palco | — | 49.2 | 49.04 | — | 0.33% | 12.47×4.25 | 12.36×4.26 | 0.9948 | forma desenhada à mão na configuração |
| APROVADO | S-034 | Apoio Palco | — | 18.65 | 18.67 | — | 0.11% | 10.8×1.77 | 10.71×1.78 | 0.9906 | forma desenhada à mão na configuração |
| APROVADO | S-035 | Cluster | 32.33 | 32.17 | 32.22 | 0.34% | 0.16% | 6.58×4.9 | 6.58×4.91 | 0.9964 |  |
| APROVADO | S-037 | Platéia | — | 278.38 | 278.73 | — | 0.13% | 19.15×17.75 | 19.14×17.76 | 0.9977 | forma desenhada à mão na configuração |
| APROVADO | S-040 | Hall Auditório | 80.43 | 80.06 | 79.83 | 0.75% | 0.29% | 11.92×7.62 | 11.87×7.43 | 0.9853 |  |
| APROVADO | S-042 | Sala sem nome 4 | — | 27.36 | 27.43 | — | 0.26% | 9.68×3.65 | 9.67×3.65 | 0.9927 |  |
| APROVADO | T-003 | Sala de Aula (60 alunos) | 64.99 | 64.82 | 64.87 | 0.18% | 0.08% | 9.57×6.77 | 9.58×6.78 | 0.9977 |  |
| APROVADO | T-004 | Sala de Aula (60 alunos) | 64.99 | 64.82 | 64.87 | 0.18% | 0.08% | 9.57×6.77 | 9.58×6.78 | 0.9977 |  |
| APROVADO | T-005 | Biblioteca / Videoteca / Mediateca | 278.4 | 280.22 | 282.39 | 1.43% | 0.77% | 19.8×14.7 | 19.78×14.71 | 0.9894 |  |
| APROVADO | T-006 | Sala de Aula (120 alunos) | 132.91 | 130.67 | 130.72 | 1.65% | 0.04% | 13.6×9.68 | 13.61×9.68 | 0.9985 |  |
| APROVADO | T-007 | Sala de Aula (45 alunos) | 48.28 | 48.8 | 48.82 | 1.12% | 0.04% | 7.4×6.72 | 7.41×6.73 | 0.9976 |  |
| APROVADO | T-008 | Sala de Aula (45 alunos) | 48.28 | 48.96 | 49.0 | 1.49% | 0.08% | 7.42×6.72 | 7.43×6.73 | 0.9972 |  |
| APROVADO | T-009 | Sala de Aula (45 alunos) | 48.28 | 48.8 | 48.82 | 1.12% | 0.04% | 7.4×6.72 | 7.41×6.73 | 0.9976 |  |
| APROVADO | T-010 | Sala de Aula (45 alunos) | 48.28 | 48.96 | 49.0 | 1.49% | 0.08% | 7.42×6.72 | 7.43×6.73 | 0.9972 |  |
| APROVADO | T-014 | Plataforma Elevatória | — | 1.5 | 1.51 | — | 0.67% | 1.38×1.1 | 1.38×1.11 | 0.9841 | forma desenhada à mão na configuração |
| APROVADO | T-017 | Sala sem nome 1 | — | 20.74 | 20.8 | — | 0.29% | 5.35×3.9 | 5.36×3.89 | 0.9942 |  |
| APROVADO | T-019 | Escada | — | 30.71 | 30.63 | — | 0.26% | 5.9×5.4 | 5.91×5.41 | 0.9945 | forma desenhada à mão na configuração |
| APROVADO | T-020 | Área aberta 3 | — | 10.19 | 10.29 | — | 0.98% | 10.37×3.59 | 10.36×3.59 | 0.9815 |  |
| APROVADO | T-022 | Escada | — | 34.2 | 34.13 | — | 0.2% | 6.2×5.7 | 6.21×5.71 | 0.995 | forma desenhada à mão na configuração |
| APROVADO | T-025 | Área aberta 5 | — | 8.96 | 9.03 | — | 0.78% | 8.98×3.1 | 8.97×3.11 | 0.9824 |  |
| APROVADO | T-032 | Área aberta 6 | — | 8.69 | 8.76 | — | 0.81% | 4.92×2.75 | 4.93×2.76 | 0.9874 |  |
| APROVADO | T-036 | Área aberta 7 | — | 45.96 | 46.0 | — | 0.09% | 10.78×5.12 | 10.78×5.13 | 0.9959 |  |
| APROVADO | T-037 | Sala sem nome 8 | — | 7.73 | 7.78 | — | 0.65% | 3.55×2.52 | 3.56×2.52 | 0.9878 |  |
| APROVADO | T-040 | Secretaria | — | 50.5 | 50.52 | — | 0.04% | 7.7×6.68 | 7.64×6.62 | 0.9906 | forma desenhada à mão na configuração |
| APROVADO | T-041 | Rampa | — | 8.81 | 8.81 | — | 0.0% | 9.53×0.93 | 9.53×0.93 | 0.9926 |  |
| APROVADO | T-044 | SAA | — | 20.12 | 20.2 | — | 0.4% | 5.62×3.62 | 5.62×3.61 | 0.9903 | forma desenhada à mão na configuração |
| APROVADO | T-047 | Platéia | — | 87.13 | 86.21 | — | 1.06% | 14.88×6.42 | 14.74×6.43 | 0.9878 | forma desenhada à mão na configuração |
| APROVADO | T-048 | Palco | — | 49.2 | 48.8 | — | 0.81% | 12.42×4.25 | 12.39×4.23 | 0.9886 | forma desenhada à mão na configuração |
| APROVADO | T-049 | Apoio Palco | — | 18.65 | 18.67 | — | 0.11% | 10.8×1.77 | 10.7×1.78 | 0.9907 | forma desenhada à mão na configuração |
| APROVADO | T-050 | Sala do Coordenador | — | 6.37 | 6.37 | — | 0.0% | 3.62×1.77 | 3.59×1.78 | 0.9896 | forma desenhada à mão na configuração |
| APROVADO | T-053 | Área aberta 9 | — | 8.05 | 8.05 | — | 0.0% | 5.55×1.45 | 5.56×1.46 | 0.9946 |  |
| APROVADO | T-057 | Área aberta 11 | — | 13.96 | 13.96 | — | 0.0% | 9.97×1.4 | 9.98×1.41 | 0.9949 |  |
