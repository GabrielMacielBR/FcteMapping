"""Formulário configurável: categorias, andares e etiquetas vêm de config/form.json."""
import json
from pathlib import Path

from pydantic import BaseModel, Field, ValidationError, field_validator

# Categorias que a análise de IA pode sugerir. Ficam sempre válidas.
CORE_CATEGORIES = ('sala_de_aula', 'espaco_de_estudo', 'corredor', 'area_externa',
                   'biblioteca', 'lanchonete', 'outro', 'desconhecido')


class Choice(BaseModel):
    value: str = Field(pattern=r'^[a-z0-9_]{1,60}$')
    label: str = Field(min_length=1, max_length=60)


class FormConfig(BaseModel):
    categories: list[Choice] = Field(min_length=1, max_length=60)
    floors: list[str] = Field(max_length=60)
    tags: list[str] = Field(max_length=80)

    @field_validator('floors', 'tags')
    @classmethod
    def short_text(cls, values):
        cleaned = [value.strip()[:50] for value in values if value.strip()]
        return list(dict.fromkeys(cleaned))

    def category_values(self) -> set[str]:
        return {choice.value for choice in self.categories} | set(CORE_CATEGORIES)


DEFAULT = FormConfig(
    categories=[Choice(value=value, label=label) for value, label in (
        ('sala_de_aula', 'Sala de aula'), ('espaco_de_estudo', 'Espaço de estudo'),
        ('corredor', 'Corredor'), ('area_externa', 'Área externa'), ('biblioteca', 'Biblioteca'),
        ('lanchonete', 'Lanchonete'), ('outro', 'Outro'), ('desconhecido', 'Desconhecido'))],
    floors=['Subsolo', 'Térreo'] + [f'{n}º andar' for n in range(1, 11)],
    tags=[],
)


def load_form(path: Path) -> FormConfig:
    """Arquivo ausente usa o padrão. Arquivo inválido impede o servidor de subir."""
    try:
        raw = path.read_text(encoding='utf-8-sig')
    except FileNotFoundError:
        return DEFAULT
    try:
        return FormConfig.model_validate(json.loads(raw))
    except (ValueError, ValidationError) as exc:
        raise RuntimeError(f'{path} inválido: {exc}') from None
