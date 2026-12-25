# Extractos de muestra (`sample_statements/`)

> **PRIVACIDAD**: Todo lo que guardes en las subcarpetas de este directorio está **excluido en `.gitignore`** y nunca se subirá a Git. Solo este `README.md` y los archivos `.gitkeep` se mantienen versionados.

Cuando tengas los extractos descargados, déjalos en la subcarpeta correspondiente para que podamos analizarlos y construir los parsers reales de la **Fase 1**:

| Bróker | Subcarpeta | Formato recomendado | Dónde descargarlo |
| :--- | :--- | :--- | :--- |
| **Trade Republic** | `trade_republic/` | **PDF** (extracto de cuenta oficial) | Perfil → Actividad / Extractos → Extracto de cuenta |
| **Revolut** | `revolut/` | **CSV** (si solo permite PDF, añade también el PDF) | En cada producto (Acciones / Cripto / Materias primas) → Extractos → Extracto de cuenta |
| **Revolut X** | `revolut_x/` | **CSV** | Historial / Cuenta → Exportar transacciones |
| **Interactive Brokers** | `interactive_brokers/` | **CSV** (Activity Statement con todas las secciones) | Informes → Extractos → Extracto de actividad |
| **Trading 212** | `trading212/` | **CSV** | Historial → Exportar |

Una vez que hayas colocado uno o varios extractos, avísame y empezamos a diseñar y probar los parsers reales. Para los tests automáticos del repositorio se crearán **fixtures anonimizados** con datos ficticios dentro de `backend/tests/fixtures/`.
