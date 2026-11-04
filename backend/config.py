from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[1] / '.env',
        env_file_encoding='utf-8', extra='ignore',
    )
    vision_provider: Literal['mock', 'gemini'] = 'mock'
    vision_model: str = Field(default='gemini-3.5-flash-lite', pattern=r'^[a-zA-Z0-9.-]+$')
    gemini_api_key: SecretStr = SecretStr('')
    vision_timeout_seconds: int = Field(default=90, ge=1, le=120)
    max_image_bytes: int = Field(default=10 * 1024 * 1024, ge=1, le=20 * 1024 * 1024)
    data_dir: Path = Path(__file__).resolve().parents[1] / 'data'
    building_catalog_path: Path = Path(__file__).resolve().parents[1] / 'config' / 'buildings.geojson'
    storage_provider: Literal['sqlite', 'supabase'] = 'sqlite'
    supabase_url: str = ''
    supabase_secret_key: SecretStr = SecretStr('')
    supabase_bucket: str = Field(default='campus-photos', pattern=r'^[a-z0-9-]+$')
    app_username: str = 'equipe'
    app_password: SecretStr = SecretStr('')
    app_require_auth: bool = False
    map_tile_url: str = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
    map_attribution: str = '© OpenStreetMap contributors'

    @model_validator(mode='after')
    def secure_deployment(self):
        if self.app_require_auth and len(self.app_password.get_secret_value()) < 16:
            raise ValueError('Deploy exige APP_PASSWORD com pelo menos 16 caracteres.')
        if self.storage_provider == 'supabase':
            url = urlsplit(self.supabase_url)
            if url.scheme != 'https' or not url.hostname or url.username or url.password or url.query or url.fragment or url.path not in ('', '/'):
                raise ValueError('SUPABASE_URL deve ser a URL HTTPS do projeto, sem caminhos ou credenciais.')
            if not self.supabase_secret_key.get_secret_value().strip():
                raise ValueError('Configure SUPABASE_SECRET_KEY somente no backend.')
        return self
