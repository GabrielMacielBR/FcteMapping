from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class Privacy(BaseModel):
    """Registro auditável da censura automática aplicada a esta foto."""
    model_config = ConfigDict(extra='forbid')
    faces_blurred: int = Field(default=0, ge=0)
    plates_blurred: int = Field(default=0, ge=0)
    text_blurred: int = Field(default=0, ge=0)
    engine: str = 'unavailable'


class VisibleObject(BaseModel):
    model_config = ConfigDict(extra='forbid')
    tipo: str = Field(max_length=100)
    estado: Literal['visivel', 'desconhecido', 'nao_verificado']
    observacao: str = Field(max_length=500)


class VisionSuggestion(BaseModel):
    model_config = ConfigDict(extra='forbid')
    categoria_sugerida: Literal[
        'sala_de_aula', 'espaco_de_estudo', 'corredor', 'area_externa',
        'biblioteca', 'lanchonete', 'outro', 'desconhecido',
    ]
    descricao_visual: str = Field(max_length=2000)
    objetos: list[VisibleObject] = Field(max_length=50)
    textos_visiveis: list[str] = Field(max_length=30)
    limitacoes: list[str] = Field(max_length=20)


class AnalysisResponse(BaseModel):
    provider: str
    model: str
    simulated: bool
    requires_human_review: bool = True
    suggestion: VisionSuggestion
    usage: dict[str, int | None] | None = None
