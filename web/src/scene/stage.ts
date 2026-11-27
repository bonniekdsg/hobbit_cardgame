/**
 * Palco: renderer, câmera, luzes, ambiente de reflexo e o anteparo que recebe
 * as sombras. Não sabe nada sobre cartas ou interação.
 */

import {
  AmbientLight,
  BackSide,
  Color,
  DirectionalLight,
  Group,
  Mesh,
  MeshBasicMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  ShadowMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
  VSMShadowMap,
  WebGLRenderer,
  type Texture,
} from "three";
import { Spring, SPRINGS } from "../core/spring";

export const FOV = 30;

export class Stage {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(FOV, 1, 0.1, 80);
  readonly cards = new Group();
  readonly key: DirectionalLight;
  readonly maxAnisotropy: number;

  /** Câmera guiada por molas: distância, alvo e paralaxe do ponteiro. */
  readonly cam = {
    distance: new Spring(7, SPRINGS.camera),
    tx: new Spring(0, SPRINGS.camera),
    ty: new Spring(0, SPRINGS.camera),
    px: new Spring(0, SPRINGS.soft),
    py: new Spring(0, SPRINGS.soft),
  };

  width = 1;
  height = 1;
  /** Ambiente de reflexo, compartilhado com a cena do álbum. */
  readonly envTexture: Texture;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = SRGBColorSpace;
    // Khronos PBR Neutral: preserva matiz e saturação das ilustrações.
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = VSMShadowMap;
    this.maxAnisotropy = this.renderer.capabilities.getMaxAnisotropy();

    this.envTexture = this.buildEnvironment();
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = 1;

    // Preenchimento neutro e uniforme: mantém a cor da arte fiel ao original
    // (medido: mediana render/textura por canal, ver README).
    this.scene.add(new AmbientLight(0xe9edff, 1.81));

    // Luz principal: alto à esquerda, projeta as sombras entre as cartas.
    this.key = new DirectionalLight(0xffffff, 1.35);
    this.key.position.set(-2.6, 3.4, 6.5);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    this.key.shadow.radius = 14;
    this.key.shadow.blurSamples = 8; // medido: 20→8 economiza ~3 ms/quadro (11%) sem perda visível
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.01;
    const sc = this.key.shadow.camera;
    sc.left = -4.5; sc.right = 4.5; sc.top = 4.5; sc.bottom = -4.5;
    sc.near = 1; sc.far = 16;
    this.scene.add(this.key, this.key.target);

    // Anteparo invisível que só recebe sombra: dá chão à composição.
    const catcher = new Mesh(new PlaneGeometry(40, 40), new ShadowMaterial({ color: 0x010402, opacity: 0.34 }));
    catcher.position.z = -1.15;
    catcher.receiveShadow = true;
    this.scene.add(catcher);

    this.scene.add(this.cards);
  }

  /**
   * Ambiente de reflexo próprio: estúdio escuro com três softboxes. É o que
   * aparece no verniz (clearcoat) quando a carta inclina — o "reflexo sutil".
   */
  private buildEnvironment(): Texture {
    const env = new Scene();
    env.add(new Mesh(new SphereGeometry(20, 32, 16), new MeshBasicMaterial({ color: new Color(0x0b120c), side: BackSide })));
    const panel = (w: number, h: number, color: number, intensity: number, pos: Vector3) => {
      const m = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ color: new Color(color).multiplyScalar(intensity) }));
      m.position.copy(pos);
      m.lookAt(0, 0, 0);
      env.add(m);
    };
    panel(9, 5, 0xfff0d8, 3.2, new Vector3(-6, 7, 9)); // softbox principal, quente
    panel(3, 12, 0xd9e6ff, 1.6, new Vector3(10, 1, 4)); // recorte frio à direita
    panel(14, 1.4, 0xffe2b0, 2.2, new Vector3(0, 10, -2)); // faixa dourada no alto
    panel(16, 6, 0x2a3a26, 1, new Vector3(0, -9, 6)); // rebatedor verde no chão
    const pmrem = new PMREMGenerator(this.renderer);
    const tex = pmrem.fromScene(env, 0.035).texture;
    pmrem.dispose();
    env.traverse((o) => {
      if (o instanceof Mesh) {
        o.geometry.dispose();
        (o.material as MeshBasicMaterial).dispose();
      }
    });
    return tex;
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  get aspect(): number {
    return this.width / this.height;
  }

  /** Avança as molas da câmera. Retorna `true` se ainda houver movimento. */
  updateCamera(dt: number): boolean {
    let moving = false;
    for (const s of Object.values(this.cam)) moving = s.step(dt) || moving;
    const d = this.cam.distance.value;
    const tx = this.cam.tx.value, ty = this.cam.ty.value;
    this.camera.position.set(tx + this.cam.px.value * d * 0.045, ty + this.cam.py.value * d * 0.03, d);
    this.camera.lookAt(tx, ty, 0);
    return moving;
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.envTexture.dispose();
    this.renderer.dispose();
  }
}
