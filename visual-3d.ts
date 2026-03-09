/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// tslint:disable:organize-imports
// tslint:disable:ban-malformed-import-paths
// tslint:disable:no-new-decorators

import {LitElement, css, html} from 'lit';
import {customElement, property} from 'lit/decorators.js';
import {Analyser} from './analyser';

import * as THREE from 'three';
import {EXRLoader} from 'three/addons/loaders/EXRLoader.js';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {ShaderPass} from 'three/addons/postprocessing/ShaderPass.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';
import {FXAAShader} from 'three/addons/shaders/FXAAShader.js';
import {fs as backdropFS, vs as backdropVS} from './backdrop-shader';
import {vs as sphereVS} from './sphere-shader';

/**
 * 3D live audio visual.
 */
@customElement('gdm-live-audio-visuals-3d')
export class GdmLiveAudioVisuals3D extends LitElement {
  @property({type: String})
  backgroundImage: string | null = null;

  private inputAnalyser!: Analyser;
  private outputAnalyser!: Analyser;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private backdrop!: THREE.Mesh;
  private composer!: EffectComposer;
  private sphere!: THREE.Mesh;
  private prevTime = 0;
  private rotation = new THREE.Vector3(0, 0, 0);

  private _outputNode!: AudioNode;

  @property()
  set outputNode(node: AudioNode) {
    this._outputNode = node;
    this.outputAnalyser = new Analyser(this._outputNode);
  }

  get outputNode() {
    return this._outputNode;
  }

  private _inputNode!: AudioNode;

  @property()
  set inputNode(node: AudioNode) {
    this._inputNode = node;
    this.inputAnalyser = new Analyser(this._inputNode);
  }

  get inputNode() {
    return this._inputNode;
  }

  @property({type: Boolean})
  isTouched = false;

  @property({type: Number})
  touchDeltaX = 0;

  @property({type: Number})
  touchDeltaY = 0;

  @property({type: Number})
  fingers = 0;

  @property({type: Number})
  breathingRate = 1.0;

  @property({type: Number})
  touchPressure = 0;

  @property({type: Number})
  touchDuration = 0;

  private touchIntensity = 0;
  private smoothedDeltaX = 0;
  private smoothedDeltaY = 0;
  private smoothedPressure = 0;
  private breathingPhase = 0;

  private canvas!: HTMLCanvasElement;

  static styles = css`
    canvas {
      width: 100% !important;
      height: 100% !important;
      position: absolute;
      inset: 0;
      image-rendering: pixelated;
    }
  `;

  connectedCallback() {
    super.connectedCallback();
  }

  private init() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x100c14);

    const backdrop = new THREE.Mesh(
      new THREE.IcosahedronGeometry(10, 5),
      new THREE.RawShaderMaterial({
        uniforms: {
          resolution: {value: new THREE.Vector2(1, 1)},
          rand: {value: 0},
        },
        vertexShader: backdropVS,
        fragmentShader: backdropFS,
        glslVersion: THREE.GLSL3,
      }),
    );
    backdrop.material.side = THREE.BackSide;
    this.scene.add(backdrop);
    this.backdrop = backdrop;

    const camera = new THREE.PerspectiveCamera(
      75,
      window.innerWidth / window.innerHeight,
      0.1,
      1000,
    );
    camera.position.set(2, -2, 5);
    this.camera = camera;

    const renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: !true,
      alpha: true, // Allow transparent background
    });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(window.devicePixelRatio / 1);

    const geometry = new THREE.IcosahedronGeometry(1, 10);

    new EXRLoader().load('piz_compressed.exr', (texture: THREE.Texture) => {
      texture.mapping = THREE.EquirectangularReflectionMapping;
      const exrCubeRenderTarget = pmremGenerator.fromEquirectangular(texture);
      sphereMaterial.envMap = exrCubeRenderTarget.texture;
      sphere.visible = true;
    });

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    pmremGenerator.compileEquirectangularShader();

    const sphereMaterial = new THREE.MeshStandardMaterial({
      color: 0x000010,
      metalness: 0.5,
      roughness: 0.1,
      emissive: 0x000010,
      emissiveIntensity: 1.5,
    });

    sphereMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.time = {value: 0};
      shader.uniforms.inputData = {value: new THREE.Vector4()};
      shader.uniforms.outputData = {value: new THREE.Vector4()};
      shader.uniforms.emotionColor = {value: new THREE.Color(0x000010)};
      shader.uniforms.touchIntensity = {value: 0};
      shader.uniforms.touchDelta = {value: new THREE.Vector2()};
      shader.uniforms.fingers = {value: 1};
      shader.uniforms.touchPressure = {value: 0};
      shader.uniforms.touchDuration = {value: 0};

      sphereMaterial.userData.shader = shader;

      shader.vertexShader = sphereVS;

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
         uniform vec3 emotionColor;`
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        'vec4 diffuseColor = vec4( diffuse, opacity );',
        'vec4 diffuseColor = vec4( emotionColor, opacity );'
      );
    };

    const sphere = new THREE.Mesh(geometry, sphereMaterial);
    this.scene.add(sphere);
    sphere.visible = true; // Always visible, even if EXR fails to load

    this.sphere = sphere;

    const renderPass = new RenderPass(this.scene, camera);

    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      5,
      0.5,
      0,
    );

    const fxaaPass = new ShaderPass(FXAAShader);

    const composer = new EffectComposer(renderer);
    composer.addPass(renderPass);
    // composer.addPass(fxaaPass);
    composer.addPass(bloomPass);

    this.composer = composer;

    function onWindowResize() {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      const dPR = renderer.getPixelRatio();
      const w = window.innerWidth;
      const h = window.innerHeight;
      backdrop.material.uniforms.resolution.value.set(w * dPR, h * dPR);
      renderer.setSize(w, h);
      composer.setSize(w, h);
      fxaaPass.material.uniforms['resolution'].value.set(
        1 / (w * dPR),
        1 / (h * dPR),
      );
    }

    window.addEventListener('resize', onWindowResize);
    onWindowResize();

    this.animation();
  }

  private animation() {
    requestAnimationFrame(() => this.animation());

    this.inputAnalyser.update();
    this.outputAnalyser.update();

    const t = performance.now();
    const dt = (t - this.prevTime) / (1000 / 60);
    this.prevTime = t;
    const backdropMaterial = this.backdrop.material as THREE.RawShaderMaterial;
    const sphereMaterial = this.sphere.material as THREE.MeshStandardMaterial;

    backdropMaterial.uniforms.rand.value = Math.random() * 10000;

    const targetIntensity = this.isTouched ? 1.0 : 0.0;
    this.touchIntensity += (targetIntensity - this.touchIntensity) * 0.05; // Slower, more organic swell

    this.smoothedDeltaX += (this.touchDeltaX - this.smoothedDeltaX) * 0.1;
    this.smoothedDeltaY += (this.touchDeltaY - this.smoothedDeltaY) * 0.1;
    this.smoothedPressure += (this.touchPressure - this.smoothedPressure) * 0.1;

    // Biological Breathing Phase Accumulation
    // Base rate: ~15 breaths per minute = 0.25 Hz. At 60fps, dt is ~1.
    // 0.25 * 2 * PI / 60 ≈ 0.026
    this.breathingPhase += dt * 0.026 * this.breathingRate;
    const breath = Math.sin(this.breathingPhase); // Ranges from -1 to 1

    if (sphereMaterial.userData.shader) {
      sphereMaterial.userData.shader.uniforms.touchIntensity.value = this.touchIntensity;
      sphereMaterial.userData.shader.uniforms.touchDelta.value.set(this.smoothedDeltaX, this.smoothedDeltaY);
      sphereMaterial.userData.shader.uniforms.fingers.value = Math.max(1, this.fingers);
      sphereMaterial.userData.shader.uniforms.touchPressure.value = this.smoothedPressure;
      sphereMaterial.userData.shader.uniforms.touchDuration.value = this.touchDuration;
      
      // Rhythmic biological pulsation (throbbing)
      // Pressure and duration increase the throb rate and intensity
      const pulseRate = 8.0 + (this.fingers * 2.0) + (this.smoothedPressure * 10.0) + (this.outputAnalyser.data[0] / 255 * 5.0);
      const throb = Math.pow(Math.sin(t * 0.001 * pulseRate), 2.0);

      // Apply breathing to scale (volume)
      // Pressure causes the orb to compress slightly, duration causes it to swell
      const pressureCompression = this.smoothedPressure * 0.1;
      const durationSwell = Math.min(0.2, this.touchDuration * 0.02);
      
      this.sphere.scale.setScalar(
        1 + (0.15 * this.outputAnalyser.data[1]) / 255 + (0.15 * this.touchIntensity) + (0.08 * throb * this.touchIntensity) + (0.08 * breath) - pressureCompression + durationSwell,
      );

      const f = 0.001;
      this.rotation.x += (dt * f * 0.5 * this.outputAnalyser.data[1]) / 255;
      this.rotation.z += (dt * f * 0.5 * this.inputAnalyser.data[1]) / 255;
      this.rotation.y += (dt * f * 0.25 * this.inputAnalyser.data[2]) / 255;
      this.rotation.y += (dt * f * 0.25 * this.outputAnalyser.data[2]) / 255;

      const euler = new THREE.Euler(
        this.rotation.x,
        this.rotation.y,
        this.rotation.z,
      );
      const quaternion = new THREE.Quaternion().setFromEuler(euler);
      const vector = new THREE.Vector3(0, 0, 5);
      vector.applyQuaternion(quaternion);
      this.camera.position.copy(vector);
      this.camera.lookAt(this.sphere.position);

      sphereMaterial.userData.shader.uniforms.time.value +=
        (dt * 0.1 * this.outputAnalyser.data[0]) / 255;
      sphereMaterial.userData.shader.uniforms.inputData.value.set(
        (1 * this.inputAnalyser.data[0]) / 255,
        (0.1 * this.inputAnalyser.data[1]) / 255,
        (10 * this.inputAnalyser.data[2]) / 255,
        0,
      );
      sphereMaterial.userData.shader.uniforms.outputData.value.set(
        (2 * this.outputAnalyser.data[0]) / 255,
        (0.1 * this.outputAnalyser.data[1]) / 255,
        (10 * this.outputAnalyser.data[2]) / 255,
        0,
      );

      // Emotion color logic - Fleshy, flushed tones
      const agitation = this.outputAnalyser.data[0] / 255;
      
      const calmColor = new THREE.Color(0x1a050a); // Deep dark flesh/blood
      const agitatedColor = new THREE.Color(0xff1133); // Hot flushed pink/red
      const touchColor = new THREE.Color(0xff4488); // Highly sensitive bright pink
      const deepTouchColor = new THREE.Color(0xffffff); // White-hot intensity for high pressure/duration
      
      let currentColor = calmColor.clone().lerp(agitatedColor, agitation * 1.5);
      if (this.isTouched) {
        currentColor = currentColor.lerp(touchColor, this.touchIntensity);
        // Add white-hot intensity based on pressure and duration
        const heat = Math.min(1.0, (this.smoothedPressure * 0.5) + (this.touchDuration * 0.05));
        currentColor = currentColor.lerp(deepTouchColor, heat * this.touchIntensity);
      }
      
      sphereMaterial.userData.shader.uniforms.emotionColor.value.copy(currentColor);
      sphereMaterial.emissive.copy(currentColor);
      
      // Apply breathing to illumination (brightness)
      // Pressure and duration increase the overall glow
      const heatGlow = (this.smoothedPressure * 2.0) + Math.min(2.0, this.touchDuration * 0.2);
      sphereMaterial.emissiveIntensity = 1.0 + (agitation * 3.0) + (this.touchIntensity * 2.5) + (throb * 1.5 * this.touchIntensity) + (0.6 * breath) + heatGlow;
    }

    this.composer.render();
  }

  protected updated(changedProperties: Map<string, any>) {
    if (changedProperties.has('backgroundImage') && this.scene && this.backdrop) {
      if (this.backgroundImage) {
        this.scene.background = null;
        this.backdrop.visible = false;
      } else {
        this.scene.background = new THREE.Color(0x100c14);
        this.backdrop.visible = true;
      }
    }
  }

  protected firstUpdated() {
    this.canvas = this.shadowRoot!.querySelector('canvas') as HTMLCanvasElement;
    this.init();
  }

  protected render() {
    return html`<canvas></canvas>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'gdm-live-audio-visuals-3d': GdmLiveAudioVisuals3D;
  }
}
