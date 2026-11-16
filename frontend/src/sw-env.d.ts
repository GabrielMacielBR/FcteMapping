/* Lista de arquivos do build que o vite-plugin-pwa escreve no lugar de `self.__WB_MANIFEST`. */
interface WorkerGlobalScope {
  __WB_MANIFEST: (string | {url: string; revision: string | null})[];
}
