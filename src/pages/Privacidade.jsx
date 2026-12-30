import { Link } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, Mail, ShieldCheck } from 'lucide-react'
import { CONTROLADOR, TERMOS_DATA, TERMOS_VERSAO } from '../lib/constants'
import { Alert, Badge, Card } from '../components/ui'
import Logo from '../components/Logo'

/*
 * Política de privacidade e termos de uso.
 *
 * Página pública: quem ainda não tem conta precisa lê-la ANTES de aceitar, e o
 * link do cadastro aponta para cá. Não é decoração — é o art. 9º da LGPD, que
 * manda dizer ao titular, em linguagem clara, o que se faz com o dado dele.
 *
 * O texto descreve o que o sistema REALMENTE faz. Se o comportamento mudar
 * (dado novo, compartilhamento novo, prazo novo), este texto muda junto e a
 * versão sobe em src/lib/constants.js → TERMOS_VERSAO. Aí o app volta a pedir
 * o aceite de todo mundo.
 */

/** Uma linha do quadro "o que guardamos e por quê". */
function Linha({ dado, para, base }) {
  return (
    <tr>
      <td><b>{dado}</b></td>
      <td>{para}</td>
      <td className="small dim">{base}</td>
    </tr>
  )
}

export default function Privacidade() {
  const semControlador = !CONTROLADOR.nome || !CONTROLADOR.email
  const mesmaPessoa = CONTROLADOR.encarregado === CONTROLADOR.nome

  return (
    <div className="lp">
      <header className="lp-nav">
        <Link to="/"><Logo size={36} /></Link>
        <nav className="lp-nav-links">
          <Link to="/vitrine">Academias</Link>
          <Link to="/mapa">Mapa</Link>
          <Link to="/login">Entrar</Link>
        </nav>
        <Link to="/" className="btn btn-ghost">
          <ArrowLeft size={16} /> Início
        </Link>
      </header>

      <div className="page" style={{ maxWidth: 820, margin: '0 auto', paddingBottom: 48 }}>
        <div className="col" style={{ gap: 6, marginBottom: 18 }}>
          <Badge tom="brand"><ShieldCheck size={12} /> LGPD · Lei 13.709/2018</Badge>
          <h1 style={{ fontSize: '1.6rem', marginTop: 8 }}>Política de Privacidade e Termos de Uso</h1>
          <span className="small dim">
            Versão {TERMOS_VERSAO} · em vigor desde {TERMOS_DATA}
          </span>
        </div>

        {semControlador && (
          <Alert tom="warn" icon={AlertTriangle}>
            <b>Esta cópia do GJITSU ainda não identificou o responsável pelos dados.</b>{' '}
            Quem opera o sistema precisa preencher o nome da empresa, o CNPJ e o contato do
            encarregado em <code>src/lib/constants.js → CONTROLADOR</code>. Sem isso, o titular
            não tem a quem recorrer — e a lei exige que tenha (arts. 9º e 41).
          </Alert>
        )}

        <Card className="card-pad col" style={{ gap: 22, marginTop: 16 }}>
          <section>
            <h2>1. Quem trata os seus dados</h2>
            <p>
              O GJITSU é o sistema que a sua academia usa para organizar treinos, presenças,
              graduações e mensalidades. Nessa relação, <b>a academia em que você treina é a
              controladora</b> dos seus dados: é ela quem decide o que registrar sobre os alunos
              dela e por quanto tempo. Quem opera o GJITSU atua como <b>operador</b>, tratando os
              dados por conta e ordem da academia — e, no que diz respeito à sua conta de acesso
              (e-mail e senha), como controlador.
            </p>
            {!semControlador && (
              <p className="small">
                {/* operando como pessoa física, quem responde pelo sistema e o
                    encarregado são a mesma pessoa: uma linha só, em vez de
                    repetir o nome duas vezes */}
                {mesmaPessoa ? 'Operador e encarregado (DPO)' : 'Operador'}:{' '}
                <b>{CONTROLADOR.nome}</b>
                {CONTROLADOR.cnpj ? ` — CNPJ ${CONTROLADOR.cnpj}` : ''}
                {CONTROLADOR.endereco ? `, ${CONTROLADOR.endereco}` : ''}.
                {!mesmaPessoa && (
                  <>
                    <br />
                    Encarregado (DPO): <b>{CONTROLADOR.encarregado || '—'}</b>
                  </>
                )}
                <br />
                Contato para exercer os seus direitos:{' '}
                <a href={`mailto:${CONTROLADOR.email}`}>
                  <Mail size={12} style={{ verticalAlign: -2 }} /> {CONTROLADOR.email}
                </a>
              </p>
            )}
          </section>

          <section>
            <h2>2. O que guardamos, para quê e com que base legal</h2>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Dado</th><th>Para quê</th><th>Base legal (LGPD)</th></tr>
                </thead>
                <tbody>
                  <Linha
                    dado="Nome, e-mail, telefone"
                    para="Identificar você na academia e permitir o acesso à conta"
                    base="Art. 7º, V — execução do contrato"
                  />
                  <Linha
                    dado="CPF e data de nascimento"
                    para="Contrato e mensalidade; a idade define a faixa etária da turma e o ritmo de graduação"
                    base="Art. 7º, V e II"
                  />
                  <Linha
                    dado="Foto de perfil"
                    para="Reconhecer quem está na chamada e na lista de presença"
                    base="Art. 7º, I — consentimento"
                  />
                  <Linha
                    dado="Peso, altura"
                    para="Acompanhamento físico, quando você preenche"
                    base="Art. 7º, I — consentimento"
                  />
                  <Linha
                    dado="Restrições para o treino"
                    para="Proteger você no tatame: o professor precisa saber o que evitar antes de conduzir o treino"
                    base="Art. 11, II, 'a' e 'e' — consentimento específico e proteção da vida"
                  />
                  <Linha
                    dado="Contato de emergência"
                    para="Avisar alguém se algo acontecer com você durante a aula"
                    base="Art. 7º, VII — proteção da vida"
                  />
                  <Linha
                    dado="Presenças, graduações, tempo de treino"
                    para="Histórico do seu percurso na academia"
                    base="Art. 7º, V — execução do contrato"
                  />
                  <Linha
                    dado="Mensalidades, contratos e recebimentos"
                    para="Cobrança e registro contábil da academia"
                    base="Art. 7º, II e V — obrigação legal e contrato"
                  />
                  <Linha
                    dado="Nome e telefone de quem pede aula experimental"
                    para="A academia entrar em contato para confirmar a aula"
                    base="Art. 7º, I — consentimento, registrado com data"
                  />
                </tbody>
              </table>
            </div>
            <p className="small dim">
              O que não está nesta lista, não coletamos. Não há rastreamento de navegação, perfil
              comportamental, publicidade nem venda de dados a terceiros — em nenhuma hipótese.
            </p>
          </section>

          <section>
            <h2>3. Crianças e adolescentes</h2>
            <p>
              Menores treinam cadastrados como <b>dependentes</b> de um responsável, que é quem abre
              o aplicativo por eles — a criança não tem login próprio. Cadastrar um dependente,
              guardar a foto dele e registrar informações de saúde dependem de{' '}
              <b>autorização específica e destacada do responsável</b> (art. 14, §1º), pedida no
              momento do cadastro e registrada com data. O responsável pode retirar qualquer dessas
              autorizações quando quiser, em <b>Meu perfil → Privacidade e dados</b>: o dado que ela
              sustentava é apagado na mesma hora.
            </p>
            <p className="small dim">
              Só coletamos do menor o necessário para ele treinar e ser protegido no tatame. Nada
              do dependente é usado para qualquer outra finalidade.
            </p>
          </section>

          <section>
            <h2>4. Informação de saúde</h2>
            <p>
              Lesão, restrição e alergia são <b>dados sensíveis</b>. Eles só entram no sistema com a
              sua autorização expressa — o próprio banco de dados recusa o registro sem ela — e são
              vistos apenas por você e por quem conduz o seu treino na academia (direção,
              professores e instrutores). <b>Toda vez que alguém da equipe abre essa ficha, o acesso
              fica registrado</b>, e você vê a lista de quem olhou em Meu perfil. Outros alunos nunca
              têm acesso.
            </p>
            <p>
              E pedimos o <b>mínimo</b>: o campo se chama <i>restrições para o treino</i> e cabe em
              300 caracteres porque o que interessa é o que o professor precisa <b>evitar</b> — não
              o seu diagnóstico, a sua medicação nem o seu histórico médico. <b>Não escreva nada
              disso ali</b>, e se já tiver escrito, apague: é dado que não temos motivo para
              guardar.
            </p>
          </section>

          <section>
            <h2>5. Quem mais tem acesso</h2>
            <p>Os seus dados ficam guardados na estrutura destes fornecedores, e em mais ninguém:</p>
            <ul>
              <li>
                <b>Supabase</b> — banco de dados, contas e arquivos. Servidores fora do Brasil.
              </li>
              <li>
                <b>GitHub</b> — hospedagem do aplicativo. Servidores fora do Brasil.
              </li>
              <li>
                <b>OpenStreetMap</b> — mapa das unidades. Recebe apenas o <i>endereço da academia</i>,
                nunca dado de aluno.
              </li>
              <li>
                <b>Mercado Pago</b> — só para o dono da academia que paga a assinatura do GJITSU por Pix.
                Recebe o primeiro nome, o e-mail e o valor, para gerar a cobrança. Nunca dado de aluno.
              </li>
            </ul>
            <p>
              Se você ativar as <b>notificações no celular</b>, elas passam pelo serviço do seu
              próprio aparelho ou navegador (Google, Apple, Mozilla ou Microsoft). O conteúdo vai
              cifrado: só o seu aparelho consegue ler. Dá para desligar quando quiser em Meu perfil. As
              mesmas mensagens ficam no sininho do app por 60 dias, e só você as vê.
            </p>
            <p className="small">
              Por estarem fora do país, há <b>transferência internacional de dados</b> (arts. 33 a
              36). Ela acontece para viabilizar o serviço que você contratou, e os fornecedores
              acima oferecem cláusulas contratuais de proteção compatíveis com a LGPD. Dentro da
              academia, o acesso é por função: quem dá aula vê quem treina com ele; o financeiro é
              da direção; <b>aluno não vê o cadastro de aluno</b>.
            </p>
          </section>

          <section>
            <h2>6. Por quanto tempo guardamos</h2>
            <ul>
              <li>
                <b>Enquanto você tiver conta</b>: cadastro, presenças, graduações e histórico de
                treino.
              </li>
              <li>
                <b>Pedido de aula experimental</b>: 12 meses a partir da data da aula. Depois disso o
                contato é apagado automaticamente.
              </li>
              <li>
                <b>Registro de quem acessou seus dados</b>: 24 meses.
              </li>
              <li>
                <b>Mensalidades, recebimentos e contratos</b>: permanecem pelo prazo exigido pela
                legislação fiscal e contábil, mesmo depois de você encerrar a conta — mas então já
                sem o seu nome, desvinculados de você (art. 16, I).
              </li>
            </ul>
          </section>

          <section>
            <h2>7. Os seus direitos, e como exercê-los</h2>
            <p>
              O art. 18 da LGPD lhe dá o direito de saber o que guardamos, corrigir, levar embora,
              revogar autorizações e pedir a exclusão. No GJITSU isso não passa por formulário nem
              por espera: está em <b>Meu perfil → Privacidade e dados</b>, e funciona na hora.
            </p>
            <ul>
              <li><b>Confirmação e acesso</b> — o seu cadastro está em Meu perfil, aberto e editável.</li>
              <li><b>Portabilidade</b> — o botão <i>Baixar meus dados</i> gera um arquivo JSON com tudo o que o sistema guarda sobre você e sobre os seus dependentes.</li>
              <li><b>Correção</b> — você edita o próprio cadastro; a academia não edita os seus dados pessoais, só o seu vínculo com ela.</li>
              <li><b>Revogação do consentimento</b> — a lista de autorizações traz um botão para retirar cada uma. O dado correspondente é apagado junto.</li>
              <li><b>Eliminação</b> — <i>Excluir minha conta</i> apaga nome, e-mail, telefone, CPF, nascimento, foto e informação de saúde, suas e dos seus dependentes, e encerra o acesso.</li>
              <li><b>Transparência sobre o uso</b> — a lista de acessos mostra quem da equipe abriu a sua ficha sensível e quando.</li>
            </ul>
            {!semControlador && (
              <p className="small">
                Preferindo falar com uma pessoa, escreva para o encarregado:{' '}
                <a href={`mailto:${CONTROLADOR.email}`}>{CONTROLADOR.email}</a>. O prazo de resposta
                é de 15 dias. Você também pode reclamar à ANPD (gov.br/anpd).
              </p>
            )}
          </section>

          <section>
            <h2>8. Segurança</h2>
            <p>
              O acesso é por conta e senha, e o que cada pessoa enxerga é decidido no banco de
              dados, não na tela — quem não tem direito a um dado não o recebe nem forçando a
              requisição. As fotos de perfil ficam em área fechada, acessível só por link temporário
              e apenas para quem já poderia ver aquele cadastro. Nenhum sistema é infalível: se um
              incidente relevante acontecer, a academia e os titulares afetados serão comunicados, e
              a ANPD também, como manda o art. 48.
            </p>
          </section>

          <section>
            <h2>9. Cookies e armazenamento no seu aparelho</h2>
            <p>
              Não usamos cookies de rastreamento nem de publicidade. O aplicativo guarda no próprio
              navegador apenas o necessário para você continuar conectado e para lembrar preferências
              de tela. Limpar os dados do site remove tudo isso.
            </p>
          </section>

          <section>
            <h2>10. Termos de uso</h2>
            <p>
              A conta é pessoal e a senha é sua responsabilidade. Você se compromete a informar dados
              verdadeiros e a não usar o sistema para acessar informação de outra pessoa. A academia
              decide quem entra, qual o seu papel e o que você pode ver dentro dela. O serviço é
              oferecido como está, e o histórico registrado (presenças, graduações, pagamentos) é
              responsabilidade da academia que o registrou. O descumprimento destes termos pode levar
              ao encerramento do acesso.
            </p>
          </section>

          <section>
            <h2>11. Mudanças nesta política</h2>
            <p>
              Quando o texto mudar de um jeito que altere o que se faz com os seus dados, a versão
              sobe e o aplicativo pede o seu aceite outra vez, antes de continuar. As autorizações
              antigas ficam registradas como estavam — é assim que se sabe o que valia em cada época.
            </p>
            <p className="small dim">Versão {TERMOS_VERSAO}, de {TERMOS_DATA}.</p>
          </section>
        </Card>
      </div>

      <footer className="lp-rodape">
        <Logo size={30} subtitulo={null} />
        <div className="lp-nav-links">
          <Link to="/">Início</Link>
          <Link to="/vitrine">Vitrine de academias</Link>
          <Link to="/login">Entrar</Link>
        </div>
        <span className="small dim">© {new Date().getFullYear()} GJITSU</span>
      </footer>
    </div>
  )
}
