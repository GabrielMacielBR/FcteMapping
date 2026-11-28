/* 07 · Avaliações (Figma 41:1608) com dados reais, para qualquer lugar clicado no mapa:
   Resumo (41:1609: estrelas, resumo, marcas +/−, recentes) · Avaliar (41:1697: "Como estava
   agora?", estrelas, marcas, comentário) · Entrar com Google (41:1777) · Obrigado (41:1876).
   Rota: local/<predio>/<sala>[/avaliar]. Tudo público sai das views sem autor. */
import {useEffect, useRef, useState} from 'react';
import {Botao, BotaoRedondo, Chip, Estrelas, Folha, Milton} from '../../ui/componentes.tsx';
import {Icone} from '../../ui/Icone.tsx';
import {voltar} from '../navegacao.ts';
import {useEnviarAvaliacao} from '../avaliar.tsx';
import {contaDisponivel, detalhesDe, resumoDe, type AlvoTipo, type Recente, type Resumo} from '../conta.ts';
import {idDaSala, type SalaAberta} from '../../shared/sala-aberta.ts';

/* Marcas de cada tipo de lugar: as positivas aparecem em verde no resumo, as outras em laranja. */
interface Tipo {alvo: AlvoTipo; icone: string; positivas: string[]; negativas: string[]}
export function tipoDoLugar(l: SalaAberta): Tipo {
  const t = `${l.categoria} ${l.nome}`.toLowerCase();
  if (/banheiro|sanit|wc|vesti/.test(t)) return {alvo: 'local', icone: 'badges/banheiro', positivas: ['Limpo', 'Tinha papel', 'Acessível'], negativas: ['Sem sabonete', 'Fila', 'Cheiro']};
  if (/sala|aula|laborat|lab\b|audit|anfit/.test(t)) return {alvo: 'sala', icone: 'badges/aula', positivas: ['Ar funcionando', 'Projetor ok', 'Muitas tomadas'], negativas: ['Projetor falhou', 'Poucas tomadas', 'Barulho', 'Cadeiras ruins']};
  if (/cantina|lanch|caf|copa|restaur/.test(t)) return {alvo: 'local', icone: 'badges/ru', positivas: ['Comida boa', 'Preço justo', 'Rápido'], negativas: ['Fila', 'Caro', 'Fechado']};
  return {alvo: 'local', icone: 'destaques/local', positivas: ['Limpo', 'Tranquilo', 'Aberto'], negativas: ['Cheio', 'Barulho', 'Fechado']};
}

const quandoFoi = (iso: string) => {
  const dias = Math.floor((Date.now() - new Date(iso).getTime()) / 864e5);
  return dias <= 0 ? 'hoje' : dias === 1 ? 'ontem' : `há ${dias} dias`;
};

export function AvaliarLugar({lugar, abrirAvaliar}: {lugar: SalaAberta; abrirAvaliar: boolean}) {
  const tipo = tipoDoLugar(lugar);
  const id = idDaSala(lugar);
  const [resumo, setResumo] = useState<Resumo | null | undefined>(undefined);
  const [marcasPub, setMarcasPub] = useState<{marca: string; vezes: number}[]>([]);
  const [recentes, setRecentes] = useState<Recente[]>([]);
  useEffect(() => {
    void resumoDe(tipo.alvo, id).then(setResumo).catch(() => setResumo(null));
    void detalhesDe(tipo.alvo, id).then((d) => { setMarcasPub(d.marcas); setRecentes(d.recentes); }).catch(() => {});
  }, [tipo.alvo, id]);

  const [aberta, setAberta] = useState(abrirAvaliar);
  const [estrelas, setEstrelas] = useState(0);
  const [marcas, setMarcas] = useState<string[]>([]);
  const comentario = useRef<HTMLInputElement>(null);
  const {enviar, enviando, erro, folhaLogin} = useEnviarAvaliacao();
  const tem = resumo && resumo.total > 0 && resumo.nota !== null;
  const linha = [lugar.predioNome, lugar.andar].filter(Boolean).join(' · ');
  const positiva = (m: string) => tipo.positivas.includes(m);

  return (
    <div className="pagina">
      <header className="topo topo--local">
        <BotaoRedondo icone="acoes/voltar" rotulo="Voltar" tamanho={36} onClick={() => voltar('')} />
        <Icone nome={tipo.icone} tamanho={40} />
        <div className="topo-texto"><h1>{lugar.nome}</h1><p>{linha || lugar.categoria}</p></div>
      </header>

      <section className="cartao cartao--grande resumo-local">
        <header className="topo"><Milton tamanho={32} seguir={false} humor={resumo === undefined ? 'pensando' : 'neutro'} />
          <div className="topo-texto">
            <h2 className="t-h2">{resumo === undefined ? 'Vendo as avaliações…' : tem ? `Resumo de ${resumo!.total} ${resumo!.total === 1 ? 'avaliação' : 'avaliações'}` : 'Ninguém avaliou ainda'}</h2>
            <p className="t-legenda">{tem && resumo!.ultima ? `última ${quandoFoi(resumo!.ultima)}` : 'últimos 30 dias'}</p>
          </div>
        </header>
        {tem && <div className="nota-linha"><Estrelas valor={resumo!.nota!} /><strong>{resumo!.nota!.toLocaleString('pt-BR')}</strong></div>}
        <p className="t-corpo">{!contaDisponivel ? 'As avaliações ainda não estão ligadas neste site.'
          : tem ? `Quem passou por aqui deu ${resumo!.nota!.toLocaleString('pt-BR')} de 5.${marcasPub[0] ? ` O mais citado: “${marcasPub[0].marca.toLowerCase()}”.` : ''}`
          : 'Seja a primeira pessoa a contar como está. Leva 5 segundos.'}</p>
        {marcasPub.length > 0 && (
          <div className="chips">{marcasPub.map((m) => (
            <span key={m.marca} className={`etiqueta etiqueta--${positiva(m.marca) ? 'sucesso' : 'alerta'}`}>{positiva(m.marca) ? '+' : '−'} {m.marca.toLowerCase()}</span>
          ))}</div>
        )}
        <p className="fonte">Fonte: avaliações de alunos no app</p>
      </section>

      {recentes.length > 0 && <>
        <h2 className="t-h2">Recentes</h2>
        <ul className="lista-simples">
          {recentes.map((r) => (
            <li key={r.id} className="cartao"><p className="t-legenda">{'★'.repeat(r.nota)}{'☆'.repeat(5 - r.nota)} &nbsp;{quandoFoi(r.criado_em)}</p><p className="t-pequeno forte">{r.comentario}</p></li>
          ))}
        </ul>
      </>}

      <div className="rodape-fixo"><Botao bloco onClick={() => setAberta(true)}>Avaliar</Botao></div>

      <Folha aberta={aberta} aoFechar={() => setAberta(false)} rotulo="Como estava agora?">
        <h2 className="t-h1 centro">Como estava agora?</h2>
        <div className="centro-flex"><Estrelas valor={estrelas} aoMudar={setEstrelas} tamanho={40} /></div>
        <div className="chips">
          {[...tipo.positivas, ...tipo.negativas].map((m) => (
            <Chip key={m} className="chip-contorno" ativo={marcas.includes(m)} onClick={() => setMarcas(marcas.includes(m) ? marcas.filter((x) => x !== m) : [...marcas, m])}>{m}</Chip>
          ))}
        </div>
        <input ref={comentario} className="campo" placeholder="Comentário (opcional)" maxLength={280} />
        {erro && <p className="t-legenda erro-envio" role="alert">{erro}</p>}
        <Botao bloco disabled={!estrelas || enviando}
          onClick={() => { setAberta(false); void enviar({alvo_tipo: tipo.alvo, alvo_id: id, nota: estrelas, marcas, comentario: comentario.current?.value}); }}>
          {enviando ? 'Enviando…' : estrelas ? 'Enviar' : 'Toque nas estrelas'}</Botao>
      </Folha>
      {folhaLogin}
    </div>
  );
}
