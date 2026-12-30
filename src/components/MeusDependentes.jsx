import { useCallback, useEffect, useState } from 'react'
import {
  Award,
  Baby,
  CalendarCheck,
  Camera,
  History,
  Pencil,
  Plus,
  Trash2,
  UserPlus,
  X,
  Maximize2,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useCarga } from '../lib/aoVivo'
import { useAuth } from '../lib/auth'
import { useToast } from '../lib/toast'
import BaixarCertificado from './BaixarCertificado'
import { useConfirm } from '../lib/confirm'
import { FAIXA_MAP, TERMOS_VERSAO } from '../lib/constants'
import { data as fmtData, primeiroNome } from '../lib/format'
import FotoPerfil from './FotoPerfil'
import { ampliarFoto } from '../lib/ampliarFoto'
import { useEscolherFoto } from './EscolherFoto'
import AjustarFoto from './AjustarFoto'
import TempoDeTreino from './TempoDeTreino'
import {
  Alert,
  Avatar,
  Badge,
  Belt,
  Button,
  Card,
  CardHead,
  Empty,
  Input,
  Loading,
  Modal,
  Select,
  Textarea,
} from './ui'

/*
 * Dependentes: os filhos que treinam e o responsável que administra.
 *
 * O dependente é um perfil como outro qualquer — tem faixa, presença, extrato
 * de treino e mensalidade — só que sem conta de acesso. Quem responde por ele
 * é quem o criou, e o pai não precisa treinar para inscrever o filho.
 */

const VAZIO = {
  id: null,
  nome: '',
  data_nascimento: '',
  sexo: 'NAO_INFORMADO',
  observacoes: '',
  // as autorizações do art. 14: nascem desmarcadas, e é o responsável quem marca
  autSaude: false,
  autImagem: false,
}

const SEXOS = [
  { valor: 'NAO_INFORMADO', label: 'Não informar' },
  { valor: 'M', label: 'Masculino' },
  { valor: 'F', label: 'Feminino' },
  { valor: 'OUTRO', label: 'Outro' },
]

/** '2014-03-02' → 11 (anos completos) */
function idade(nascimento) {
  if (!nascimento) return null
  const d = new Date(`${String(nascimento).slice(0, 10)}T12:00:00`)
  if (Number.isNaN(d.getTime())) return null
  const hoje = new Date()
  let anos = hoje.getFullYear() - d.getFullYear()
  const mes = hoje.getMonth() - d.getMonth()
  if (mes < 0 || (mes === 0 && hoje.getDate() < d.getDate())) anos -= 1
  return anos
}

export default function MeusDependentes() {
  const { profile } = useAuth()
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()

  const [lista, setLista] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [form, setForm] = useState(null)
  const [salvando, setSalvando] = useState(false)
  // dependente aberto na ficha: cada um tem a própria contabilização
  const [ficha, setFicha] = useState(null)
  // foto escolhida no cadastro novo, ainda sem perfil onde gravar
  const [foto, setFoto] = useState(null)
  const [previa, setPrevia] = useState(null)
  // o arquivo escolhido, aberto para enquadrar antes de virar a foto do cadastro
  const [ajustando, setAjustando] = useState(null)
  // câmera frontal: é foto de rosto
  const escolherFoto = useEscolherFoto({ camera: 'user', onArquivos: ([arquivo]) => setAjustando(arquivo) })

  const buscar = useCallback(async (vale) => {
    if (!profile?.id) return

    /*
     * Por FUNÇÃO, não por select.
     *
     * Nascimento e observações de saúde saíram do alcance da API (o privilégio
     * de coluna foi revogado no banco, seção 10 do schema): ninguém monta uma
     * consulta e leva o dado sensível de uma criança. `meus_dependentes_detalhe`
     * devolve isso a quem responde por ela — e mais o estado de cada
     * autorização, que é o que deixa o formulário abrir já marcado no que foi
     * autorizado.
     */
    const { data, error } = await supabase.rpc('meus_dependentes_detalhe')

    if (!vale({ error })) return
    if (error) toastErro(traduzErro(error))

    /*
     * As academias vêm dos VÍNCULOS, não do campo `academia_id` do perfil —
     * que é só o contexto padrão. Um filho pode treinar em duas academias, e
     * dois filhos podem treinar em academias diferentes.
     */
    const ids = (data ?? []).map((d) => d.id)
    const { data: vinculos } = ids.length
      ? await supabase
          .from('academia_membros')
          .select('user_id, academia:academias(nome)')
          .in('user_id', ids)
          .eq('status', 'ATIVO')
      : { data: [] }

    const porPessoa = {}
    for (const v of vinculos ?? []) {
      if (!v.academia?.nome) continue
      porPessoa[v.user_id] = [...(porPessoa[v.user_id] ?? []), v.academia.nome]
    }

    setLista((data ?? []).map((d) => ({
      ...d,
      // a função devolve o nome solto; a tela sempre leu `academia.nome`
      academia: d.academia_nome ? { nome: d.academia_nome } : null,
      academias: (porPessoa[d.id] ?? []).sort(),
    })))
    setCarregando(false)
  }, [profile?.id, toastErro])

  const carregar = useCarga(buscar, ['profiles', 'academia_membros'], setCarregando)

  /** Fecha o formulário e descarta a prévia da foto escolhida. */
  function fecharForm() {
    if (previa) URL.revokeObjectURL(previa)
    setFoto(null)
    setPrevia(null)
    setForm(null)
  }

  /** O recorte enquadrado vira a foto do cadastro (sobe depois do insert). */
  function aoAjustar(recorte) {
    if (previa) URL.revokeObjectURL(previa)
    setFoto(recorte)
    setPrevia(URL.createObjectURL(recorte))
    setAjustando(null)
  }

  /**
   * A foto do cadastro NOVO é enviada depois do insert.
   *
   * A pasta no bucket é o id do perfil, e ele só existe depois de gravado —
   * por isso o arquivo fica em memória enquanto o formulário está aberto. Se o
   * envio falhar, o cadastro continua valendo: a foto é o acessório, não o
   * dependente.
   */
  async function enviarFotoNova(perfilId) {
    const ext = (foto.name.split('.').pop() || 'jpg').toLowerCase()
    const caminho = `${perfilId}/${Date.now()}.${ext}`

    const { error } = await supabase.storage
      .from('avatares')
      .upload(caminho, foto, { cacheControl: '3600', upsert: true, contentType: foto.type })

    if (error) {
      toastErro(`Dependente cadastrado, mas a foto não subiu: ${traduzErro(error)}`)
      return
    }

    const { data } = supabase.storage.from('avatares').getPublicUrl(caminho)
    // a autorização de imagem já foi registrada em salvar_dependente; sem ela
    // o banco recusa esta gravação, e é essa a intenção
    const { error: erroUrl } = await supabase
      .from('profiles')
      .update({ avatar_url: data?.publicUrl })
      .eq('id', perfilId)
    if (erroUrl) toastErro(`Dependente salvo, mas a foto não foi vinculada: ${traduzErro(erroUrl)}`)
  }

  /*
   * Cadastrar e editar passam pela MESMA função do banco.
   *
   * Não é preciosismo: o dado de uma criança só entra com a autorização do
   * responsável registrada (LGPD, art. 14, §1º), e no cadastro novo o perfil
   * ainda não existe quando o formulário é enviado — a autorização não teria a
   * quem apontar. A função resolve a ordem numa transação só: cria a pessoa,
   * registra as autorizações e só então grava a observação de saúde. Se
   * qualquer passo falhar, nada fica pela metade.
   */
  async function salvar(e) {
    e.preventDefault()
    if (!form.nome.trim()) return toastErro('Informe o nome do dependente.')

    const temObs = String(form.observacoes ?? '').trim().length > 0
    if (temObs && !form.autSaude) {
      return toastErro('Para registrar uma restrição para o treino, marque a autorização logo abaixo do campo.')
    }
    if (foto && !form.autImagem) {
      return toastErro('Para guardar a foto do dependente, marque a autorização de uso da imagem.')
    }

    setSalvando(true)

    const { data: id, error } = await supabase.rpc('salvar_dependente', {
      p_nome: form.nome.trim(),
      p_nascimento: form.data_nascimento || null,
      p_sexo: form.sexo,
      p_observacoes: form.observacoes || null,
      p_id: form.id,
      p_aut_saude: form.autSaude,
      p_aut_imagem: form.autImagem,
      p_versao_termo: TERMOS_VERSAO,
    })

    if (error) {
      setSalvando(false)
      return toastErro(traduzErro(error))
    }

    if (foto && id) await enviarFotoNova(id)

    setSalvando(false)
    sucesso(form.id
      ? 'Dependente atualizado.'
      : `${form.nome.trim()} foi cadastrado como seu dependente.`)

    fecharForm()
    carregar()
  }

  async function remover(d) {
    const ok = await confirmar({
      titulo: 'Remover este dependente?',
      item: d.nome,
      mensagem: 'A exclusão é definitiva e leva junto todo o histórico dele.',
      consequencias: [
        'Presenças e tempo de treino apurado',
        'Graduações registradas',
        'O vínculo com a academia e as mensalidades',
      ],
      confirmar: 'Remover dependente',
    })
    if (!ok) return

    const { error } = await supabase.from('profiles').delete().eq('id', d.id)
    if (error) return toastErro(traduzErro(error))

    sucesso('Dependente removido.')
    carregar()
  }

  return (
    <Card>
      <CardHead
        title="Meus dependentes"
        subtitle="Filhos e menores que você inscreve e acompanha"
      >
        <Button size="sm" variant="primary" icon={Plus} onClick={() => setForm(VAZIO)}>
          Novo dependente
        </Button>
      </CardHead>

      <div className="card-body col" style={{ gap: 12 }}>
        {carregando ? (
          <Loading altura={110} />
        ) : lista.length === 0 ? (
          <Empty icon={Baby} title="Nenhum dependente">
            Cadastre aqui quem você inscreve na academia — um filho, por exemplo. Você não
            precisa treinar para administrar o treino dele.
          </Empty>
        ) : (
          <div className="list">
            {lista.map((d) => {
              const anos = idade(d.data_nascimento)
              return (
                <div className="list-item" key={d.id}>
                  {/* a foto do dependente é trocada aqui mesmo, pelo responsável */}
                  <FotoPerfil perfil={d} size="lg" onTrocou={carregar} />

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="person-name truncate">{d.nome}</div>
                    <div className="small dim row-tight">
                      {anos != null && <span>{anos} anos</span>}
                      {/* uma etiqueta por academia: cada filho pode treinar em
                          lugares diferentes, e o mesmo filho em mais de um */}
                      {d.academias.length > 0
                        ? d.academias.map((nome) => (
                            <Badge key={nome} tom="accent">{nome}</Badge>
                          ))
                        : <Badge tom="warn">Sem academia</Badge>}
                    </div>
                  </div>

                  <Belt faixa={d.faixa} graus={d.graus} comTexto={false} />

                  <div className="row-tight" style={{ gap: 4, flexWrap: 'nowrap' }}>
                    {/* a ficha dele: graduação, tempo de treino e frequência */}
                    <button
                      className="icon-btn"
                      title="Ver treinos e graduação"
                      aria-label="Ver treinos e graduação"
                      onClick={() => setFicha(d)}
                    >
                      <History size={15} />
                    </button>
                    <button
                      className="icon-btn"
                      title="Editar dependente"
                      aria-label="Editar dependente"
                      onClick={() =>
                        setForm({
                          id: d.id,
                          nome: d.nome ?? '',
                          data_nascimento: d.data_nascimento ?? '',
                          sexo: d.sexo ?? 'NAO_INFORMADO',
                          observacoes: d.observacoes ?? '',
                          // o que já foi autorizado abre marcado; desmarcar
                          // revoga e apaga o dado (é o que a função faz)
                          autSaude: Boolean(d.consentimento_saude),
                          autImagem: Boolean(d.consentimento_imagem),
                        })
                      }
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      className="icon-btn"
                      title="Remover dependente"
                      aria-label="Remover dependente"
                      onClick={() => remover(d)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {lista.some((d) => !d.academia?.nome) && (
          <Alert tom="info" icon={UserPlus}>
            Para inscrever um dependente numa academia, abra o <b>link de convite</b> que ela
            fornece e escolha o nome dele na hora de solicitar.
          </Alert>
        )}
      </div>

      <Modal
        open={Boolean(form)}
        onClose={fecharForm}
        title={form?.id ? 'Editar dependente' : 'Novo dependente'}
        subtitle={form?.id ? form.nome : 'Quem você inscreve e acompanha'}
        largura={520}
        footer={
          <>
            <Button variant="ghost" onClick={fecharForm}>Cancelar</Button>
            <Button variant="primary" loading={salvando} onClick={salvar}>
              {form?.id ? 'Salvar' : 'Cadastrar dependente'}
            </Button>
          </>
        }
      >
        {form && (
          <form className="modal-body" onSubmit={salvar}>
            {/* editando, a foto já vai direto para o perfil; cadastrando, ela
                fica em memória até existir um id onde gravá-la */}
            <div className="col" style={{ alignItems: 'center', gap: 8 }}>
              {form.id ? (
                <FotoPerfil
                  perfil={lista.find((d) => d.id === form.id)}
                  size="xl"
                  onTrocou={carregar}
                />
              ) : (
                <div className="foto-perfil">
                  <button
                    type="button"
                    className="foto-alvo"
                    onClick={() =>
                      previa
                        ? ampliarFoto({
                            nome: form.nome,
                            url: previa,
                            acao: { rotulo: 'Trocar foto', onClick: escolherFoto.abrir },
                          })
                        : escolherFoto.abrir()
                    }
                    aria-label={previa ? 'Ver ou trocar a foto' : 'Adicionar foto'}
                    title={previa ? 'Ver ou trocar a foto' : 'Adicionar foto'}
                  >
                    <Avatar nome={form.nome} url={previa} size="xl" ampliar={false} />
                    <span className="foto-overlay">{previa ? <Maximize2 size={18} /> : <Camera size={18} />}</span>
                  </button>

                  {previa && (
                    <button
                      type="button"
                      className="foto-remover"
                      onClick={() => {
                        URL.revokeObjectURL(previa)
                        setFoto(null)
                        setPrevia(null)
                      }}
                      aria-label="Descartar a foto"
                      title="Descartar a foto"
                    >
                      <X size={13} />
                    </button>
                  )}

                  {escolherFoto.elemento}

                  <AjustarFoto
                    arquivo={ajustando}
                    titulo="Ajustar a foto do dependente"
                    onCancelar={() => setAjustando(null)}
                    onConfirmar={aoAjustar}
                  />
                </div>
              )}

              <span className="small dim">
                {form.id ? 'Clique na foto para trocar' : 'Foto (opcional) — clique para escolher'}
              </span>
            </div>

            <div className="form-grid">
              <Input
                label="Nome completo"
                span2
                required
                value={form.nome}
                onChange={(e) => setForm({ ...form, nome: e.target.value })}
              />
              <Input
                label="Data de nascimento"
                type="date"
                value={form.data_nascimento}
                onChange={(e) => setForm({ ...form, data_nascimento: e.target.value })}
              />
              <Select
                label="Sexo"
                value={form.sexo}
                onChange={(e) => setForm({ ...form, sexo: e.target.value })}
              >
                {SEXOS.map((s) => <option key={s.valor} value={s.valor}>{s.label}</option>)}
              </Select>
              {/* mesmo texto do Meu perfil, de propósito: é a mesma pergunta
                  e a mesma delimitação — o que EVITAR no treino, não o
                  prontuário da criança */}
              <Textarea
                label="Restrições para o treino"
                hint="O que o professor precisa saber antes de conduzir o treino. Não escreva diagnóstico, medicação nem laudo médico."
                span2
                rows={2}
                maxLength={300}
                placeholder="Ex.: alergia a amendoim; asma — inalador na mochila"
                value={form.observacoes}
                onChange={(e) => setForm({ ...form, observacoes: e.target.value })}
              />
            </div>

            {/* ------------------------------------------------------------
                A autorização do responsável (LGPD, art. 14, §1º).
                Duas caixas separadas, porque são duas finalidades diferentes —
                consentimento tem de ser específico, e um "aceito tudo" não
                serve. Nascem desmarcadas e desmarcá-las APAGA o dado.
            ------------------------------------------------------------- */}
            <div className="col" style={{ gap: 8, marginTop: 4 }}>
              <label className="xp-consentimento">
                <input
                  type="checkbox"
                  checked={form.autSaude}
                  onChange={(e) => setForm({ ...form, autSaude: e.target.checked })}
                />
                <span className="small">
                  Autorizo que a restrição acima seja guardada e mostrada a quem conduz os treinos{' '}
                  {form.nome ? `de ${primeiroNome(form.nome)}` : 'dele'}. Cada acesso da equipe
                  fica registrado.
                </span>
              </label>

              <label className="xp-consentimento">
                <input
                  type="checkbox"
                  checked={form.autImagem}
                  onChange={(e) => setForm({ ...form, autImagem: e.target.checked })}
                />
                <span className="small">
                  Autorizo o uso da foto no cadastro. Ela fica em área restrita, visível só para a
                  direção e os professores da academia.
                </span>
              </label>

              <span className="small dim">
                Você pode retirar qualquer das duas autorizações a qualquer momento — aqui mesmo,
                ou em Privacidade e dados. O que ela sustentava é apagado junto.
              </span>
            </div>

            {!form.id && (
              <Alert tom="info" icon={Baby}>
                O dependente não tem login próprio: quem marca o check-in e acompanha a
                evolução dele é você. A faixa começa em{' '}
                <b>{FAIXA_MAP.BRANCA.label.toLowerCase()}</b> e quem gradua é o mestre da
                academia.
              </Alert>
            )}

            {form.id && form.data_nascimento && (
              <div className="small dim">
                Nasceu em {fmtData(form.data_nascimento)}
                {idade(form.data_nascimento) != null && ` · ${idade(form.data_nascimento)} anos`}
              </div>
            )}

          </form>
        )}
      </Modal>

      {ficha && <FichaDependente dependente={ficha} onClose={() => setFicha(null)} />}
    </Card>
  )
}

/* ======================== A ficha de um dependente ======================= */
/**
 * Cada dependente é um ALUNO: a presença é registrada no nome dele e o tempo
 * de treino é contabilizado separadamente. Quem marcou o check-in fica só em
 * `registrado_por` — não entra na conta de ninguém.
 *
 * Esta é a visão do responsável sobre isso. O mestre vê o mesmo pela tela de
 * Alunos, porque o dependente aparece lá como qualquer outro praticante.
 */
function FichaDependente({ dependente, onClose }) {
  const { erro: toastErro } = useToast()
  const [graduacoes, setGraduacoes] = useState([])
  const [presencas, setPresencas] = useState([])
  const [carregando, setCarregando] = useState(true)

  useEffect(() => {
    let vivo = true

    Promise.all([
      supabase
        .from('graduacoes')
        .select('id, faixa, graus, data, observacao, academia_id')
        .eq('aluno_id', dependente.id)
        .order('data', { ascending: false }),
      supabase
        .from('presencas')
        .select('id, presente, checkin_em, aula:aulas(data, titulo, filial:filiais(nome))')
        .eq('aluno_id', dependente.id)
        .order('checkin_em', { ascending: false })
        .limit(20),
    ]).then(([g, p]) => {
      if (!vivo) return
      if (g.error) toastErro(traduzErro(g.error))
      setGraduacoes(g.data ?? [])
      setPresencas(p.data ?? [])
      setCarregando(false)
    })

    return () => { vivo = false }
  }, [dependente.id, toastErro])

  const presente = presencas.filter((p) => p.presente).length

  return (
    <Modal
      open
      onClose={onClose}
      title={dependente.nome}
      subtitle={dependente.academia?.nome ?? 'Ainda sem academia'}
      largura={640}
      footer={<Button variant="ghost" onClick={onClose}>Fechar</Button>}
    >
      <div className="modal-body">
        <div className="hero" style={{ padding: 16 }}>
          <Avatar nome={dependente.nome} url={dependente.avatar_url} size="xl" />
          <div style={{ flex: 1, minWidth: 160 }}>
            <Belt faixa={dependente.faixa} graus={dependente.graus} tamanho="m" />
            <div className="small dim" style={{ marginTop: 4 }}>
              {presente} presença(s) nos últimos registros
            </div>
          </div>
        </div>

        {/* a contabilização é DELE: o check-in marcado por você conta aqui */}
        <TempoDeTreino
          alunoId={dependente.id}
          academiaId={dependente.academia_id}
          ultimaGrad={graduacoes[0]?.data ?? null}
          titulo={`Tempo de treino de ${primeiroNome(dependente.nome)}`}
        />

        {carregando ? (
          <Loading altura={120} />
        ) : (
          <>
            <div className="row-tight">
              <Award size={15} />
              <b className="small">Graduação</b>
            </div>

            {graduacoes.length === 0 ? (
              <Empty icon={Award} title="Sem graduação registrada">
                Assim que o mestre registrar uma faixa, ela aparece aqui.
              </Empty>
            ) : (
              <div className="list">
                {graduacoes.map((g) => (
                  <div className="list-item" key={g.id}>
                    <Belt faixa={g.faixa} graus={g.graus} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="small">{fmtData(g.data)}</div>
                      {g.observacao && <div className="small dim truncate">{g.observacao}</div>}
                    </div>
                    <BaixarCertificado graduacao={g} />
                  </div>
                ))}
              </div>
            )}

            <div className="row-tight" style={{ marginTop: 4 }}>
              <CalendarCheck size={15} />
              <b className="small">Frequência</b>
              <span className="small dim">últimos 20 registros</span>
            </div>

            {presencas.length === 0 ? (
              <Empty icon={CalendarCheck} title="Nenhum treino registrado">
                Marque a presença dele pela tela de Check-in.
              </Empty>
            ) : (
              <div className="list">
                {presencas.map((p) => (
                  <div className="list-item" key={p.id}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 550 }}>{p.aula?.titulo || 'Treino'}</div>
                      <div className="small dim truncate">
                        {fmtData(p.aula?.data)}
                        {p.aula?.filial?.nome ? ` · ${p.aula.filial.nome}` : ''}
                      </div>
                    </div>
                    <Badge tom={p.presente ? 'ok' : 'danger'}>
                      {p.presente ? 'Presente' : 'Falta'}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
