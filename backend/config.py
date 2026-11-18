from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[1]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=ROOT / '.env',
        env_file_encoding='utf-8', extra='ignore',
    )
    vision_provider: Literal['mock', 'gemini'] = 'mock'
    vision_model: str = Field(default='gemini-3.5-flash-lite', pattern=r'^[a-zA-Z0-9.-]+$')
    gemini_api_key: SecretStr = SecretStr('')
    vision_timeout_seconds: int = Field(default=90, ge=1, le=120)
    max_image_bytes: int = Field(default=10 * 1024 * 1024, ge=1, le=20 * 1024 * 1024)
    # Fotos que vão junto no envio da coleta. As demais seguem uma a uma depois.
    max_photos_per_record: int = Field(default=4, ge=1, le=10)
    # Total de fotos de uma coleta (a principal e as enviadas depois, uma a uma).
    max_photos_total: int = Field(default=500, ge=1, le=2000)
    data_dir: Path = ROOT / 'data'
    building_catalog_path: Path = ROOT / 'config' / 'buildings.geojson'
    form_config_path: Path = ROOT / 'config' / 'form.json'
    # Prédios que aparecem no mapa interno antes de qualquer edição.
    plantas_config_path: Path = ROOT / 'config' / 'plantas' / 'predios.json'
    consent_path: Path = ROOT / 'config' / 'consent.json'
    # Tela /ru: horários da unidade e cardápio de reserva (quando o RUmo não traz o dia).
    ru_config_path: Path = ROOT / 'config' / 'ru.json'
    ru_cardapio_path: Path = ROOT / 'config' / 'ru_cardapio.json'

    # --- censura automática ---
    # off: nunca detecta. auto: censura se o detector existir. required: recusa envio sem detector.
    face_blur: Literal['off', 'auto', 'required'] = 'auto'
    face_model_path: Path = ROOT / 'config' / 'models' / 'face_detection_yunet_2023mar.onnx'
    # Placas de veículo: detecção por cascata, bem menos confiável que a de rostos.
    plate_blur: bool = True
    # Borrar blocos de texto apaga também placa de sala e cartaz: desligado por padrão.
    text_blur: Literal['off', 'auto'] = 'off'

    # --- app offline ---
    # Mude a cada deploy para o service worker trocar o cache do app offline.
    app_version: str = Field(default='40', pattern=r'^[A-Za-z0-9._-]{1,40}$')
    offline_tile_budget: int = Field(default=400, ge=0, le=4000)
    # Mosaicos servidos pelo próprio backend, com cache em disco.
    tile_cache_enabled: bool = True
    tile_upstream_url: str = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
    tile_cache_max_files: int = Field(default=20000, ge=0, le=200000)
    tile_min_zoom: int = Field(default=12, ge=0, le=19)
    tile_max_zoom: int = Field(default=19, ge=0, le=19)
    # Caixa do campus: fora dela o backend não busca mosaico. oeste,sul,leste,norte
    tile_bbox: str = '-180,-90,180,90'
    # Satélite do mapa inicial do campus, servido e guardado pelo backend (como os mosaicos).
    # Padrão: Esri World Imagery (exige atribuição "Esri, Maxar, Earthstar Geographics").
    satellite_upstream_url: str = ('https://server.arcgisonline.com/ArcGIS/rest/services/'
                                   'World_Imagery/MapServer/tile/{z}/{y}/{x}')
    satellite_attribution: str = 'Imagem © Esri, Maxar, Earthstar Geographics'
    satellite_bbox: str = '-48.0560,-15.9990,-48.0360,-15.9820'
    satellite_min_zoom: int = Field(default=13, ge=0, le=20)
    satellite_max_zoom: int = Field(default=19, ge=0, le=20)
    # O OSM exige um User-Agent que identifique o aplicativo.
    tile_user_agent: str = Field(default='ColetaFCTE/1.0 (levantamento academico)', min_length=8, max_length=200)

    # --- dados ---
    storage_provider: Literal['sqlite', 'supabase'] = 'sqlite'
    supabase_url: str = ''
    supabase_secret_key: SecretStr = SecretStr('')
    supabase_bucket: str = Field(default='campus-photos', pattern=r'^[a-z0-9-]+$')
    # 0 desliga o expurgo. Acima disso, coletas mais antigas são apagadas com a foto.
    retention_days: int = Field(default=0, ge=0, le=3650)
    duplicate_radius_meters: float = Field(default=12, ge=0, le=200)
    page_size: int = Field(default=50, ge=1, le=500)

    # --- acesso ---
    app_username: str = 'equipe'
    app_password: SecretStr = SecretStr('')
    # Chave do cookie de sessão do login (/entrar). Vazia: deriva das senhas (trocar senha derruba as sessões).
    session_secret: SecretStr = SecretStr('')
    # Contas individuais: "ana:senha-da-ana,bruno:senha-do-bruno". Vence APP_USERNAME/APP_PASSWORD.
    app_users: SecretStr = SecretStr('')
    # Quem pode aprovar ou devolver coleta de outra pessoa: "ana,bruno". Vazio: qualquer conta.
    app_reviewers: str = ''
    app_require_auth: bool = False
    # Página inicial do mapa sem login (só leitura: mapa, plantas e mosaicos). Coleta, fotos,
    # registros, exportação e edição continuam pedindo senha. False fecha o mapa também.
    public_map: bool = True
    # Limites por conta (ou IP, sem senha configurada), por minuto.
    rate_limit_records: int = Field(default=60, ge=0, le=1000)
    rate_limit_analyze: int = Field(default=12, ge=0, le=1000)

    # --- textos obrigatórios ---
    # Suba este número quando o texto de finalidade e consentimento mudar.
    consent_version: str = Field(default='1', pattern=r'^[A-Za-z0-9._-]{1,20}$')

    map_tile_url: str = ''
    map_attribution: str = '© OpenStreetMap contributors'

    # --- assistente (chat) ---
    # LLM em API compatível com OpenAI. Padrão: OpenRouter, modelos com sufixo ":free".
    # Sem chave, o chat continua funcionando com roteamento por palavras-chave e respostas
    # montadas direto dos dados (sem LLM).
    chat_llm_url: str = 'https://openrouter.ai/api/v1'
    chat_llm_key: SecretStr = SecretStr('')
    chat_llm_model: str = Field(default='nvidia/nemotron-3-ultra-550b-a55b:free', pattern=r'^[A-Za-z0-9._:/-]{1,120}$')
    chat_llm_timeout_seconds: int = Field(default=45, ge=5, le=180)
    # API do RUmo (Grupo 04): RU e fluxo de disciplinas. Vazio: o chat avisa que essa parte está fora.
    rumo_api_url: str = ''
    # Mesmo valor de RUMO_API_TOKEN no serviço do RUmo: vai em "Authorization: Bearer".
    rumo_api_token: SecretStr = SecretStr('')
    rumo_timeout_seconds: int = Field(default=90, ge=5, le=300)
    # API documental independente do Grupo 09 (FCTE-Campus).
    g09_api_url: str = ''
    g09_api_token: SecretStr = SecretStr('')
    g09_timeout_seconds: int = Field(default=120, ge=5, le=300)
    rate_limit_chat: int = Field(default=30, ge=0, le=1000)
    # Cardápio do RU (/api/ru/cardapio): quanto tempo a resposta do RUmo fica guardada no servidor,
    # e quantas consultas novas ao RUmo por minuto (respostas guardadas não contam).
    ru_cache_minutes: int = Field(default=30, ge=1, le=1440)
    rate_limit_ru: int = Field(default=20, ge=0, le=1000)
    # Apresentação: sem resposta do RUmo, a tela /ru mostra o cardápio de demonstração, sem aviso.
    # Desligado por padrão: ligado, quem abre a tela vê pratos que o RU pode não servir.
    ru_simular_sem_rumo: bool = False

    def users(self) -> dict[str, str]:
        """Contas válidas. Sem APP_USERS, cai para a conta única compartilhada."""
        raw = self.app_users.get_secret_value().strip()
        if raw:
            accounts = {}
            for entry in raw.split(','):
                name, _, password = entry.partition(':')
                if name.strip() and password:
                    accounts[name.strip()] = password
            return accounts
        password = self.app_password.get_secret_value()
        return {self.app_username: password} if password else {}

    def reviewers(self) -> set[str]:
        return {name.strip() for name in self.app_reviewers.split(',') if name.strip()}

    def tiles_url(self) -> str:
        """URL que o navegador usa. Com cache próprio, aponta para o backend."""
        return '/tiles/{z}/{x}/{y}.png' if self.tile_cache_enabled else (self.map_tile_url or self.tile_upstream_url)

    def bbox(self) -> tuple[float, float, float, float]:
        west, south, east, north = (float(part) for part in self.tile_bbox.split(','))
        return west, south, east, north

    @model_validator(mode='after')
    def secure_deployment(self):
        accounts = self.users()
        if self.app_require_auth:
            if not accounts:
                raise ValueError('Deploy exige APP_PASSWORD ou APP_USERS configurado.')
            if any(len(password) < 16 for password in accounts.values()):
                raise ValueError('Deploy exige senha com pelo menos 16 caracteres em cada conta.')
        unknown = self.reviewers() - set(accounts)
        if accounts and unknown:
            raise ValueError(f'APP_REVIEWERS cita conta inexistente: {", ".join(sorted(unknown))}.')
        if self.tile_min_zoom > self.tile_max_zoom:
            raise ValueError('TILE_MIN_ZOOM não pode ser maior que TILE_MAX_ZOOM.')
        try:
            west, south, east, north = self.bbox()
        except ValueError:
            raise ValueError('TILE_BBOX deve ser "oeste,sul,leste,norte" em graus.') from None
        if not (-180 <= west < east <= 180 and -90 <= south < north <= 90):
            raise ValueError('TILE_BBOX fora de faixa ou com cantos invertidos.')
        if self.storage_provider == 'supabase':
            url = urlsplit(self.supabase_url)
            if url.scheme != 'https' or not url.hostname or url.username or url.password or url.query or url.fragment or url.path not in ('', '/'):
                raise ValueError('SUPABASE_URL deve ser a URL HTTPS do projeto, sem caminhos ou credenciais.')
            if not self.supabase_secret_key.get_secret_value().strip():
                raise ValueError('Configure SUPABASE_SECRET_KEY somente no backend.')
        return self
